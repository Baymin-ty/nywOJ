<template>
  <div class="promotion-page ui-list-page ui-card ui-page-card">
    <div class="sub-header ui-page-header">
      <span class="sub-title">{{ canReview ? '个人题目入库审核' : '我的入库申请' }}</span>
      <el-pagination @current-change="handleCurrentChange" :current-page="currentPage" :page-size="20"
        layout="total, prev, pager, next" :total="total" />
      <el-button-group>
        <el-button type="info" plain @click="$router.push('/p/personal')">
          <el-icon class="el-icon--left"><Files /></el-icon>
          个人题库
        </el-button>
        <el-button type="primary" @click="all">
          <el-icon class="el-icon--left"><Refresh /></el-icon>
          刷新
        </el-button>
      </el-button-group>
    </div>

    <div class="filter-row">
      <el-radio-group v-model="filter.status" @change="resetAndSearch">
        <el-radio-button label="pending">待审核</el-radio-button>
        <el-radio-button label="approved">已通过</el-radio-button>
        <el-radio-button label="rejected">已驳回</el-radio-button>
        <el-radio-button :label="null">全部</el-radio-button>
      </el-radio-group>
      <el-input v-model="filter.name" placeholder="题目标题" style="width: 200px;" clearable
        @keyup.enter="resetAndSearch" />
    </div>

    <el-table :data="list" :header-cell-style="{ textAlign: 'center' }" :cell-style="{ textAlign: 'center' }"
      empty-text="没有申请记录" v-loading="!finished">
      <el-table-column prop="pid" label="题号" width="90px" />
      <el-table-column label="题目" width="auto">
        <template #default="scope">
          <router-link class="rlink" :to="'/problem/' + scope.row.pid">{{ scope.row.title }}</router-link>
        </template>
      </el-table-column>
      <el-table-column prop="applicant" label="申请人" width="140px" />
      <el-table-column label="申请说明" width="auto">
        <template #default="scope">
          <span v-if="scope.row.note" class="note">{{ scope.row.note }}</span>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="160px">
        <template #default="scope">
          <el-tooltip v-if="scope.row.reviewNote" :content="scope.row.reviewNote" placement="top">
            <el-tag :type="statusType(scope.row.status)" effect="plain">{{ scope.row.statusLabel }}</el-tag>
          </el-tooltip>
          <el-tag v-else :type="statusType(scope.row.status)" effect="plain">{{ scope.row.statusLabel }}</el-tag>
          <div v-if="scope.row.reviewerName" class="muted reviewer">by {{ scope.row.reviewerName }}</div>
        </template>
      </el-table-column>
      <el-table-column v-if="canReview" label="操作" width="220px">
        <template #default="scope">
          <template v-if="scope.row.status === 'pending'">
            <el-button size="small" type="success" @click="openReview(scope.row, 'approve')">通过</el-button>
            <el-button size="small" type="danger" plain @click="openReview(scope.row, 'reject')">驳回</el-button>
          </template>
          <span v-else class="muted">已处理</span>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="reviewVisible" :title="reviewAction === 'approve' ? '通过入库申请' : '驳回入库申请'" width="520px">
      <div v-if="reviewTarget">
        <p class="review-target">{{ reviewTarget.title }}（P{{ reviewTarget.pid }}） · 申请人 {{ reviewTarget.applicant }}</p>
        <el-alert v-if="reviewAction === 'approve'" class="review-tip" type="info" :closable="false" show-icon
          title="通过后题目原地转入主题库：题号、测试数据、题解和历史提交都不变，作者保留对这道题的管理权。" />
        <el-checkbox v-if="reviewAction === 'approve'" v-model="publish" class="publish-box">
          同时公开题目（取消勾选则转入主题库但先保持隐藏）
        </el-checkbox>
        <el-input v-model="reviewNote" type="textarea" :rows="4" maxlength="1000" show-word-limit
          :placeholder="reviewAction === 'approve' ? '审核意见（可选）' : '驳回理由（必填），会通知给作者'" />
      </div>
      <template #footer>
        <el-button @click="reviewVisible = false">取消</el-button>
        <el-button :type="reviewAction === 'approve' ? 'success' : 'danger'" :loading="reviewing"
          @click="submitReview">
          确认{{ reviewAction === 'approve' ? '通过' : '驳回' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script>
import axios from 'axios';

export default {
  name: 'promotionReview',
  data() {
    return {
      list: [],
      total: 0,
      currentPage: 1,
      finished: false,
      canReview: false,
      filter: { status: 'pending', name: null },
      reviewVisible: false,
      reviewTarget: null,
      reviewAction: 'approve',
      reviewNote: '',
      publish: true,
      reviewing: false,
    };
  },
  methods: {
    all() {
      this.finished = false;
      axios.post('/api/problem/listPromotions', {
        pageId: this.currentPage,
        filter: this.filter,
      }).then((res) => {
        this.list = res.data.data || [];
        this.total = res.data.total || 0;
        this.canReview = !!res.data.canReview;
      }).catch((err) => {
        this.$message.error('获取申请列表失败：' + err.message);
      }).finally(() => {
        this.finished = true;
      });
    },
    resetAndSearch() {
      this.currentPage = 1;
      this.all();
    },
    handleCurrentChange(val) {
      this.currentPage = val;
      this.all();
    },
    statusType(status) {
      return { pending: 'warning', approved: 'success', rejected: 'danger' }[status] || 'info';
    },
    openReview(row, action) {
      this.reviewTarget = row;
      this.reviewAction = action;
      this.reviewNote = '';
      this.publish = true;
      this.reviewVisible = true;
    },
    submitReview() {
      if (!this.reviewTarget) return;
      if (this.reviewAction === 'reject' && !this.reviewNote.trim()) {
        this.$message.warning('驳回需要填写理由');
        return;
      }
      this.reviewing = true;
      axios.post('/api/problem/reviewPromotion', {
        promotionId: this.reviewTarget.id,
        action: this.reviewAction,
        reviewNote: this.reviewNote,
        publish: this.publish,
      }).then((res) => {
        if (res.data && res.data.status) {
          this.$message.success(this.reviewAction === 'approve' ? '已通过并转入主题库' : '已驳回');
          this.reviewVisible = false;
          this.all();
          return;
        }
        this.$message.error((res.data && res.data.message) || '操作失败');
      }).catch((err) => {
        this.$message.error('操作失败：' + err.message);
      }).finally(() => {
        this.reviewing = false;
      });
    },
  },
  mounted() {
    this.all();
  },
};
</script>

<style scoped>
.promotion-page {
  margin: 0 auto;
  max-width: 1200px;
  padding: 0 12px;
}

.sub-header {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  justify-content: space-between;
  padding: 16px 0 8px;
}

.sub-title {
  font-size: 20px;
  font-weight: 700;
}

.filter-row {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 12px;
}

.rlink {
  color: var(--el-color-primary);
  text-decoration: none;
}

.rlink:hover {
  text-decoration: underline;
}

.note {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.muted {
  color: #909399;
}

.reviewer {
  font-size: 12px;
  margin-top: 2px;
}

.review-target {
  font-weight: 600;
  margin: 0 0 12px;
}

.review-tip,
.publish-box {
  margin-bottom: 12px;
}
</style>
