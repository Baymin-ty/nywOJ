<template>
  <div class="contest-problem-list">
  <el-table class="desktop-problem-table" :data="problemList" height="600px" :header-cell-style="{ textAlign: 'center' }"
    :cell-style="{ textAlign: 'center' }" v-loading="!finished">
    <el-table-column type="index" min-width="10%">
      <template #header>
        <el-button circle aria-label="刷新题目列表" title="刷新题目列表" @click="all" color="#626aef" plain>
          <el-icon>
            <Refresh />
          </el-icon>
        </el-button>
      </template>
    </el-table-column>
    <el-table-column prop="title" label="标题" min-width="50%">
      <template #default="scope">
        <router-link class="rlink" :to="'/contest/' + cid + '/problem/' + scope.row.idx">
          {{ scope.row.title }}
        </router-link>
      </template>
    </el-table-column>
    <el-table-column v-if="ctype === 'IOI'" prop="score" label="得分" min-width="15%" />
    <el-table-column prop="weight" label="满分" min-width="15%" />
    <el-table-column prop="publisher" label="出题人" min-width="20%">
      <template #default="scope">
        <router-link class="rlink" :to="'/user/' + scope.row.publisherUid">
          {{ scope.row.publisher }}
        </router-link>
      </template>
    </el-table-column>
  </el-table>

  <section class="mobile-problem-list" v-loading="!finished" aria-label="比赛题目列表">
    <div class="mobile-list-head">
      <span>{{ problemList.length ? `共 ${problemList.length} 道题` : '题目列表' }}</span>
      <el-button circle aria-label="刷新题目列表" title="刷新题目列表" @click="all">
        <el-icon><Refresh /></el-icon>
      </el-button>
    </div>
    <el-empty v-if="finished && !problemList.length" description="暂无题目" :image-size="72" />
    <article v-for="problem in problemList" :key="problem.idx" class="mobile-problem-item">
      <div class="mobile-problem-title">
        <span class="problem-index">#{{ problem.idx }}</span>
        <router-link class="rlink" :to="`/contest/${cid}/problem/${problem.idx}`">
          {{ problem.title }}
        </router-link>
      </div>
      <div class="mobile-problem-meta">
        <span v-if="ctype === 'IOI'">得分 <strong>{{ problem.score ?? '-' }}</strong></span>
        <span>满分 <strong>{{ problem.weight }}</strong></span>
        <span class="publisher">出题人
          <router-link class="rlink" :to="`/user/${problem.publisherUid}`">{{ problem.publisher }}</router-link>
        </span>
      </div>
    </article>
  </section>
  </div>
</template>

<script>
import axios from "axios"

export default {
  name: 'contestProblemList',
  props: {
    ctype: {
      type: String
    }
  },
  data() {
    return {
      problemList: [],
      cid: 0,
      finished: false
    }
  },
  methods: {
    all() {
      this.finished = false;
      axios.post('/api/contest/getPlayerProblemList', {
        cid: this.cid
      }).then(res => {
        this.problemList = res.data.data;
        this.finished = true;
        if (this.ctype === 'IOI') {
          axios.post('/api/contest/getSingleUserLastSubmission', {
            cid: this.cid,
            uid: this.$store.state.uid
          }).then(res => {
            for (let s of res.data.data) {
              this.problemList[s.idx - 1].score = Math.round(s.score * this.problemList[s.idx - 1].weight / 100);
              this.problemList[s.idx - 1].result = s.judgeResult;
            }
          });
        }
      }).catch(err => {
        this.$message.error('获取题目列表失败' + err.message);
      }).finally(() => {
        this.finished = true;
      });
    },
  },
  mounted() {
    this.cid = this.$route.params.cid;
    this.all();
  }
}
</script>

<style scoped>
.contest-problem-list {
  min-width: 0;
}

.mobile-problem-list {
  display: none;
}

@media (max-width: 768px) {
  .desktop-problem-table {
    display: none;
  }

  .mobile-problem-list {
    display: block;
    min-height: 180px;
    overflow: hidden;
    background: var(--el-bg-color);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 8px;
  }

  .mobile-list-head {
    display: flex;
    min-height: 48px;
    padding: 4px 8px 4px 14px;
    align-items: center;
    justify-content: space-between;
    color: var(--el-text-color-secondary);
    font-size: 13px;
    font-weight: 600;
    border-bottom: 1px solid var(--el-border-color-lighter);
  }

  .mobile-list-head .el-button {
    width: 40px;
    height: 40px;
  }

  .mobile-problem-item {
    padding: 13px 14px;
    border-bottom: 1px solid var(--el-border-color-lighter);
  }

  .mobile-problem-item:last-child {
    border-bottom: 0;
  }

  .mobile-problem-title {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px;
    align-items: baseline;
    line-height: 1.45;
  }

  .mobile-problem-title .rlink {
    overflow-wrap: anywhere;
  }

  .problem-index {
    color: var(--el-text-color-placeholder);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .mobile-problem-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    margin-top: 9px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
  }

  .mobile-problem-meta strong {
    color: var(--el-text-color-primary);
    font-variant-numeric: tabular-nums;
  }

  .publisher {
    min-width: 0;
    margin-left: auto;
  }
}
</style>
