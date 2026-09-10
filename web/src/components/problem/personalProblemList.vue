<template>
  <div class="personal-page ui-list-page ui-card ui-page-card">
    <div class="sub-header ui-page-header">
      <span class="sub-title">个人题库</span>
      <el-pagination @current-change="handleCurrentChange" :current-page="currentPage" :page-size="20"
        layout="total, prev, pager, next" :total="total" />
      <el-button-group>
        <el-button type="info" plain @click="$router.push('/problem/promotions')">
          <el-icon class="el-icon--left"><Promotion /></el-icon>
          入库申请
        </el-button>
        <el-button type="warning" plain :loading="importLoading" @click="selectProblemPackage">
          <el-icon class="el-icon--left"><Upload /></el-icon>
          导入题目
        </el-button>
        <el-button type="success" :loading="creating" @click="createProblem">
          <el-icon class="el-icon--left"><Plus /></el-icon>
          新建个人题目
        </el-button>
        <el-button type="primary" @click="all">
          <el-icon class="el-icon--left"><Refresh /></el-icon>
          刷新
        </el-button>
      </el-button-group>
      <input ref="problemPackageInput" class="package-file-input" type="file" accept=".zip,application/zip"
        @change="previewProblemPackage" />
    </div>

    <el-alert class="intro" type="info" :closable="false" show-icon
      title="个人题库里的题目只有你和你邀请的协作者能看到，也不会计入公共题库、提交列表和做题统计。"
      description="题目做好后可以提交入库申请，由题目管理员审核；通过后题目原地转入主题库，题号、测试数据和历史提交都不变。" />

    <div class="filter-row ui-filter-bar">
      <el-form :inline="true" :model="filter">
        <el-form-item>
          <el-input v-model="filter.name" placeholder="题目标题或内容" style="width: 200px;" clearable
            @keyup.enter="resetAndSearch" />
        </el-form-item>
        <el-form-item>
          <el-select v-model="filter.level" placeholder="难度评级" style="width: 140px;" clearable
            @change="resetAndSearch">
            <el-option v-for="it in levels" :key="it.index" :label="it.label" :value="it.index" />
          </el-select>
        </el-form-item>
      </el-form>
      <el-button-group class="filter-actions">
        <el-button type="primary" @click="resetAndSearch">筛选</el-button>
        <el-button type="success" @click="clear">显示全部</el-button>
      </el-button-group>
    </div>

    <el-table :data="problemList" :header-cell-style="{ textAlign: 'center' }" :cell-style="{ textAlign: 'center' }"
      empty-text="个人题库还是空的，点右上角新建一道题吧" v-loading="!finished">
      <el-table-column prop="pid" label="#" width="90px" />
      <el-table-column label="标题" width="auto">
        <template #default="scope">
          <div class="title-cell">
            <router-link class="rlink" :to="'/problem/' + scope.row.pid">{{ scope.row.title }}</router-link>
            <el-tag v-if="!scope.row.isOwner" size="small" type="warning" effect="plain">协作</el-tag>
            <el-tag v-for="tag in scope.row.tags" :key="tag" size="small" type="info" class="tag-item">{{ tag }}</el-tag>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="难度评级" width="130px">
        <template #default="scope">
          <el-tag :color="levels[scope.row.level]?.color ?? '#BFBFBF'" effect="dark" disable-transitions>
            {{ levels[scope.row.level]?.label ?? '未知难度' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="入库状态" width="150px">
        <template #default="scope">
          <el-tooltip v-if="scope.row.promotion" :content="promotionTip(scope.row.promotion)" placement="top">
            <el-tag :type="statusType(scope.row.promotion.status)" effect="plain">
              {{ scope.row.promotion.statusLabel }}
            </el-tag>
          </el-tooltip>
          <span v-else class="muted">未申请</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="330px">
        <template #default="scope">
          <el-button size="small" @click="$router.push('/p/id/' + scope.row.pid + '/edit')">编辑</el-button>
          <el-button size="small" @click="$router.push('/problem/case/' + scope.row.pid)">数据</el-button>
          <el-button v-if="canApply(scope.row)" size="small" type="success" @click="openApply(scope.row)">
            申请入库
          </el-button>
          <el-button v-else-if="isPending(scope.row)" size="small" type="warning" plain
            @click="cancelApply(scope.row)">
            撤回
          </el-button>
          <el-popconfirm confirm-button-text="删除" cancel-button-text="取消" confirm-button-type="danger"
            :title="`删除 #${scope.row.pid} ${scope.row.title}？测试数据和提交记录会一并清除，不可恢复。`" width="280"
            @confirm="deleteProblem(scope.row)">
            <template #reference>
              <el-button size="small" type="danger" plain :loading="deletingPid === scope.row.pid">删除</el-button>
            </template>
          </el-popconfirm>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="applyVisible" title="申请转入主题库" width="520px">
      <div v-if="applyTarget">
        <p class="apply-target">{{ applyTarget.title }}（P{{ applyTarget.pid }}）</p>
        <el-alert v-if="applyBlockers.length" class="blockers" type="warning" :closable="false" show-icon
          title="题目还没准备好">
          <ul class="blocker-list">
            <li v-for="b in applyBlockers" :key="b">{{ b }}</li>
          </ul>
        </el-alert>
        <el-input v-model="applyNote" type="textarea" :rows="4" maxlength="1000" show-word-limit
          placeholder="给审核人的说明（可选）：题目来源、出题思路、需要注意的地方……" />
      </div>
      <template #footer>
        <el-button @click="applyVisible = false">取消</el-button>
        <el-button type="primary" :loading="applying" :disabled="applyBlockers.length > 0" @click="submitApply">
          提交申请
        </el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="importDialogVisible" title="导入题目预览" width="min(720px, 92vw)"
      :close-on-click-modal="!importLoading" :close-on-press-escape="!importLoading">
      <div v-loading="importLoading" class="import-preview" v-if="importPreview">
        <el-alert v-if="!importPreview.profileHealth?.ok" type="error" :closable="false"
          title="评测流程体检未通过，暂不能导入">
          <div v-for="item in importPreview.profileHealth?.errors || []" :key="item">{{ item }}</div>
        </el-alert>
        <el-descriptions :column="2" border class="import-summary">
          <el-descriptions-item label="标题" :span="2">{{ importPreview.title }}</el-descriptions-item>
          <el-descriptions-item label="时间限制">{{ importPreview.timeLimit }} ms</el-descriptions-item>
          <el-descriptions-item label="空间限制">{{ importPreview.memoryLimit }} MB</el-descriptions-item>
          <el-descriptions-item label="测试点">{{ importPreview.cases }} 个</el-descriptions-item>
          <el-descriptions-item label="样例">{{ importPreview.samples }} 组</el-descriptions-item>
          <el-descriptions-item label="评测流程">{{ importPreview.profile }}</el-descriptions-item>
          <el-descriptions-item label="资产">{{ importPreview.assets?.length || 0 }} 个</el-descriptions-item>
          <el-descriptions-item label="标签" :span="2">
            <el-tag v-for="tag in importPreview.tags" :key="tag" type="info" class="preview-tag">{{ tag }}</el-tag>
            <span v-if="!importPreview.tags?.length">无</span>
          </el-descriptions-item>
        </el-descriptions>
        <div class="import-file-title">包内文件（{{ importPreview.fileCount }} 个）</div>
        <el-table :data="importPreview.files" size="small" max-height="240" empty-text="无数据或资产文件">
          <el-table-column prop="name" label="文件" show-overflow-tooltip />
          <el-table-column label="大小" width="110">
            <template #default="scope">{{ formatFileSize(scope.row.size) }}</template>
          </el-table-column>
        </el-table>
        <div v-if="importPreview.fileCount > importPreview.files.length" class="file-list-tip">
          仅显示前 {{ importPreview.files.length }} 个文件
        </div>
        <el-alert class="private-tip" type="info" :closable="false"
          title="导入的题目会直接进你的个人题库，做好后可以再申请转入主题库。" />
      </div>
      <template #footer>
        <el-button @click="importDialogVisible = false" :disabled="importLoading">取消</el-button>
        <el-button type="primary" @click="confirmProblemImport" :loading="importLoading"
          :disabled="!importToken || !importPreview?.profileHealth?.ok">
          确认导入
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script>
import axios from 'axios';

export default {
  name: 'personalProblemList',
  data() {
    return {
      problemList: [],
      total: 0,
      currentPage: 1,
      finished: false,
      creating: false,
      filter: { name: null, level: null },
      levels: [
        { index: 0, label: '暂未评级', color: '#BFBFBF' },
        { index: 1, label: '入门', color: '#FE4C61' },
        { index: 2, label: '普及', color: '#FFC116' },
        { index: 3, label: '提高', color: '#52C41A' },
        { index: 4, label: '省选', color: '#3498DB' },
        { index: 5, label: 'NOI / NOI+', color: '#0E1D69' },
      ],
      applyVisible: false,
      applyTarget: null,
      applyNote: '',
      applyBlockers: [],
      applying: false,
      deletingPid: null,
      importDialogVisible: false,
      importLoading: false,
      importPreview: null,
      importToken: '',
    };
  },
  methods: {
    all() {
      this.finished = false;
      axios.post('/api/problem/getPersonalProblemList', {
        pageId: this.currentPage,
        filter: this.filter,
      }).then((res) => {
        this.problemList = res.data.data || [];
        this.total = res.data.total || 0;
      }).catch((err) => {
        this.$message.error('获取个人题库失败：' + err.message);
      }).finally(() => {
        this.finished = true;
      });
    },
    resetAndSearch() {
      this.currentPage = 1;
      this.all();
    },
    clear() {
      this.filter = { name: null, level: null };
      this.resetAndSearch();
    },
    handleCurrentChange(val) {
      this.currentPage = val;
      this.all();
    },
    createProblem() {
      this.creating = true;
      axios.post('/api/problem/createPersonalProblem').then((res) => {
        const pid = Number(res.data && res.data.pid);
        if (res.status === 200 && pid > 0) {
          this.$router.push('/p/id/' + pid + '/edit');
          return;
        }
        this.$message.error((res.data && res.data.message) || '创建失败');
      }).catch((err) => {
        this.$message.error('创建失败：' + err.message);
      }).finally(() => {
        this.creating = false;
      });
    },
    isPending(row) {
      return !!(row.promotion && row.promotion.status === 'pending');
    },
    canApply(row) {
      return row.isOwner && !this.isPending(row);
    },
    statusType(status) {
      return { pending: 'warning', approved: 'success', rejected: 'danger' }[status] || 'info';
    },
    promotionTip(p) {
      if (p.status === 'rejected' && p.reviewNote) return '驳回理由：' + p.reviewNote;
      if (p.status === 'pending') return '等待题目管理员审核';
      if (p.status === 'approved') return '已通过审核并转入主题库';
      return p.statusLabel;
    },
    async openApply(row) {
      this.applyTarget = row;
      this.applyNote = '';
      this.applyBlockers = [];
      this.applyVisible = true;
      try {
        const res = await axios.post('/api/problem/getPromotionStatus', { pid: row.pid });
        this.applyBlockers = (res.data && res.data.blockers) || [];
      } catch (err) {
        this.applyBlockers = [];
      }
    },
    submitApply() {
      if (!this.applyTarget) return;
      this.applying = true;
      axios.post('/api/problem/submitPromotion', {
        pid: this.applyTarget.pid,
        note: this.applyNote,
      }).then((res) => {
        if (res.data && res.data.promotionId) {
          this.$message.success('申请已提交，等待题目管理员审核');
          this.applyVisible = false;
          this.all();
          return;
        }
        this.$message.error((res.data && res.data.message) || '提交失败');
      }).catch((err) => {
        this.$message.error('提交失败：' + err.message);
      }).finally(() => {
        this.applying = false;
      });
    },
    cancelApply(row) {
      this.$confirm('确认撤回这道题的入库申请？', '提示', { type: 'warning' }).then(() => {
        axios.post('/api/problem/cancelPromotion', { pid: row.pid }).then((res) => {
          if (res.data && res.data.promotionId) {
            this.$message.success('已撤回');
            this.all();
            return;
          }
          this.$message.error((res.data && res.data.message) || '撤回失败');
        });
      }).catch(() => {});
    },
    selectProblemPackage() {
      this.$refs.problemPackageInput?.click();
    },
    formatFileSize(bytes) {
      const value = Number(bytes || 0);
      if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(2)} MB`;
      if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
      return `${value} B`;
    },
    async previewProblemPackage(event) {
      const input = event && event.target;
      const file = input && input.files && input.files[0];
      if (!file) return;
      this.importLoading = true;
      this.importPreview = null;
      this.importToken = '';
      try {
        const form = new FormData();
        form.append('file', file);
        const res = await axios.post('/api/problem/previewProblemImport', form, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        if (res.status !== 200 || !res.data?.token || !res.data?.preview) {
          throw new Error(res.data?.message || '无法解析题目包');
        }
        this.importToken = res.data.token;
        this.importPreview = res.data.preview;
        this.importDialogVisible = true;
      } catch (err) {
        this.$message.error(err.message || '题目包预览失败');
      } finally {
        this.importLoading = false;
        if (input) input.value = '';
      }
    },
    async confirmProblemImport() {
      if (!this.importToken) return;
      this.importLoading = true;
      try {
        // personal:true —— 这条路由主题库/个人题库共用，不带这个标记且自己有
        // problem.create 的话，题会被导进主题库
        const res = await axios.post('/api/problem/importProblem', { token: this.importToken, personal: true });
        if (res.status !== 200 || !res.data?.pid) {
          throw new Error(res.data?.message || '导入题目失败');
        }
        const pid = res.data.pid;
        this.importDialogVisible = false;
        this.$message.success(`题目 #${pid} 已导入个人题库`);
        this.$router.push(`/p/id/${pid}/edit`);
      } catch (err) {
        this.$message.error(err.message || '导入题目失败');
      } finally {
        this.importLoading = false;
      }
    },
    deleteProblem(row) {
      this.deletingPid = row.pid;
      axios.post('/api/problem/deleteProblem', { pid: row.pid }).then((res) => {
        const data = res.data || {};
        if (data.error) {
          this.$message.error(data.message || '删除失败');
          return;
        }
        this.$message.success(`题目 #${row.pid} 已删除`);
        // 删掉当前页最后一条时往前翻一页，避免停在空页
        if (this.problemList.length === 1 && this.currentPage > 1) this.currentPage -= 1;
        this.all();
      }).catch((err) => {
        this.$message.error((err.response && err.response.data && err.response.data.message) || '删除失败');
      }).finally(() => {
        this.deletingPid = null;
      });
    },
  },
  mounted() {
    this.all();
  },
};
</script>

<style scoped>
.personal-page {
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

.intro {
  margin-bottom: 12px;
}

.filter-row {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: space-between;
}

.filter-row .el-form-item {
  margin-bottom: 8px;
}

.title-cell {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  text-align: left;
}

.rlink {
  color: var(--el-color-primary);
  text-decoration: none;
}

.rlink:hover {
  text-decoration: underline;
}

.tag-item {
  font-size: 12px;
}

.muted {
  color: #909399;
}

.apply-target {
  font-weight: 600;
  margin: 0 0 12px;
}

.blockers {
  margin-bottom: 12px;
}

.blocker-list {
  margin: 4px 0 0;
  padding-left: 18px;
}

.package-file-input {
  display: none;
}

.import-preview {
  text-align: left;
}

.import-summary {
  margin-top: 12px;
}

.preview-tag {
  margin: 2px 6px 2px 0;
  cursor: default;
}

.import-file-title {
  margin: 16px 0 8px;
  font-weight: 600;
  color: var(--oj-text);
}

.file-list-tip {
  margin-top: 6px;
  color: var(--oj-muted);
  font-size: 12px;
}

.private-tip {
  margin-top: 14px;
}

@media (max-width: 768px) {
  .sub-header {
    justify-content: flex-start;
  }
}
</style>
