<template>
  <div class="contest-page ui-list-page ui-card ui-page-card">
    <div class="sub-header ui-page-header">
      <span class="sub-title">作业列表</span>
      <el-pagination @current-change="handleCurrentChange" :current-page="currentPage" :page-size="20"
        layout="total, prev, pager, next" :total="total"></el-pagination>
      <el-button-group>
        <el-popconfirm v-if="$can('contest.create')" confirm-button-text="确认" cancel-button-text="取消" title="确认添加作业?"
          @confirm="addHomework">
          <template #reference>
            <el-button type="success">
              <el-icon class="el-icon--left">
                <Plus />
              </el-icon>
              添加作业
            </el-button>
          </template>
        </el-popconfirm>
        <el-button plain :loading="!finished" @click="all">
          <el-icon class="el-icon--left">
            <Refresh />
          </el-icon>
          刷新
        </el-button>
      </el-button-group>
    </div>
    <el-table class="desktop-homework-table" :data="homeworkList" :header-cell-style="{ textAlign: 'center' }"
        :cell-style="cellStyle" empty-text="暂无作业" v-loading="!finished">
        <el-table-column prop="cid" label="#" min-width="5%" />
        <el-table-column prop="title" label="标题" min-width="28%">
          <template #default="scope">
            <router-link class="rlink" :to="'/contest/' + scope.row.cid">
              {{ scope.row.title }}
            </router-link>
            <el-tag style="margin-left: 10px;" size="small" :type="tagType[scope.row.status]">
              {{ statusText(scope.row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="start" label="开始时间" min-width="20%" />
        <el-table-column label="截止时长" min-width="12%">
          <template #default="scope">
            <span> {{ scope.row.length }} min </span>
          </template>
        </el-table-column>
        <el-table-column prop="isPublic" label="是否公开" min-width="7%">
          <template #default="scope">
            <el-tag size="small" :type="scope.row.isPublic ? 'success' : 'info'" effect="plain" round>
              {{ scope.row.isPublic ? '公开' : '私有' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="playerCnt" label="参与人数" min-width="8%">
          <template #default="scope">
            <el-icon id="picon" size="13">
              <UserFilled />
            </el-icon>
            × {{ scope.row.playerCnt }}
          </template>
        </el-table-column>
        <el-table-column prop="host" label="发布者" min-width="15%">
          <template #default="scope">
            <router-link class="rlink" :to="'/user/' + scope.row.host">
              {{ scope.row.hostName }}
            </router-link>
          </template>
        </el-table-column>
      </el-table>

    <div class="mobile-homework-list" v-loading="!finished">
      <router-link
        v-for="homework in homeworkList"
        :key="homework.cid"
        class="mobile-homework-card"
        :to="'/contest/' + homework.cid"
      >
        <div class="mobile-homework-head">
          <div class="mobile-homework-title">
            <span class="mobile-homework-id">#{{ homework.cid }}</span>
            <strong>{{ homework.title }}</strong>
          </div>
          <el-tag size="small" :type="tagType[homework.status]">
            {{ statusText(homework.status) }}
          </el-tag>
        </div>
        <div class="mobile-homework-meta">
          <span class="meta-wide"><el-icon><Clock /></el-icon>{{ homework.start }}</span>
          <span>{{ homework.length }} 分钟</span>
          <span>{{ homework.isPublic ? '公开' : '私有' }}</span>
          <span><el-icon><UserFilled /></el-icon>{{ homework.playerCnt || 0 }} 人参与</span>
          <span class="meta-wide">发布者：{{ homework.hostName || homework.host }}</span>
        </div>
      </router-link>
      <el-empty v-if="finished && !homeworkList.length" description="暂无作业" />
    </div>
  </div>
</template>

<script>
import axios from "axios"

export default {
  name: 'homeworkList',
  data() {
    return {
      homeworkList: [],
      total: 0,
      finished: false,
      currentPage: 1,
      tagType: {
        '未开始': 'primary',
        '正在进行': 'danger',
        '等待测评': 'success',
        '已结束': 'info',
      }
    }
  },
  methods: {
    cellStyle() {
      return { textAlign: 'center', padding: '14px 0' };
    },
    // 作业语境的状态文案（等待测评 = 已过 deadline，迟交窗口可能仍开放）
    statusText(status) {
      return { '正在进行': '进行中', '等待测评': '已截止' }[status] || status;
    },
    all() {
      this.finished = false;
      axios.post('/api/contest/getContestList', {
        pageId: this.currentPage,
        kind: 'homework',
      }).then(res => {
        this.homeworkList = res.data.data;
        for (const row of this.homeworkList) {
          row.isPublic = !!row.isPublic;
        }
        this.total = res.data.total;
        this.finished = true;
      }).catch(err => {
        this.$message.error('获取作业列表失败' + err.message);
      }).finally(() => {
        this.finished = true;
      });
    },
    handleCurrentChange(val) {
      this.currentPage = val;
      this.all();
    },
    addHomework() {
      axios.post('/api/contest/createContest', { format: 'homework' }).then(res => {
        if (res.status === 200) {
          this.$router.push({
            path: '/contest/' + res.data.cid,
            query: { tab: 'manageC' }
          });
        } else {
          this.$message.error('添加作业失败' + res.data.message);
        }
      });
    },
  },
  async mounted() {
    const pageId = parseInt(this.$route.query.pageId, 10);
    if (Number.isInteger(pageId) && pageId > 1) this.currentPage = pageId;
    this.all();
  }
}
</script>

<style scoped>
.contest-page {
  text-align: center;
  margin: 0 auto;
  max-width: 1400px;
}

.sub-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding-bottom: 14px;
  margin-bottom: 14px;
  border-bottom: 1px solid #ebeef5;
}

.sub-title {
  font-weight: bolder;
  color: #3f3f3f;
  white-space: nowrap;
}

.mobile-homework-list {
  display: none;
}

#picon {
  vertical-align: -2px;
}

@media (max-width: 768px) {
  .contest-page {
    width: 100%;
  }

  .sub-header {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: 10px;
  }

  .sub-header :deep(.el-pagination) {
    grid-column: 1 / -1;
    grid-row: 2;
    width: 100%;
    justify-content: center;
    flex-wrap: wrap;
  }

  .sub-header .el-button-group {
    justify-self: end;
  }

  .sub-header .el-button {
    min-height: 32px;
    padding-inline: 10px;
  }

  .desktop-homework-table {
    display: none;
  }

  .mobile-homework-list {
    display: grid;
    gap: 10px;
    min-height: 80px;
    text-align: left;
  }

  .mobile-homework-card {
    display: block;
    padding: 12px;
    border: 1px solid #e7eaf0;
    border-radius: 10px;
    background: #fff;
    color: inherit;
    text-decoration: none;
    box-shadow: 0 3px 10px rgb(15 23 42 / 3%);
  }

  .mobile-homework-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  .mobile-homework-title {
    min-width: 0;
    color: #303133;
    line-height: 1.45;
  }

  .mobile-homework-title strong {
    overflow-wrap: anywhere;
  }

  .mobile-homework-id {
    margin-right: 7px;
    color: #909399;
    font-size: 12px;
  }

  .mobile-homework-meta {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 7px 12px;
    margin-top: 11px;
    padding-top: 10px;
    border-top: 1px solid #f0f2f5;
    color: #70757f;
    font-size: 12px;
  }

  .mobile-homework-meta span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  .mobile-homework-meta .meta-wide {
    grid-column: 1 / -1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
