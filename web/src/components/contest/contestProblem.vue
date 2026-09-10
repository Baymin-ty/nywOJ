<template>
  <el-row class="contest-problem-page ui-card-grid">
    <el-col class="problem-main-col" :xs="24" :sm="24" :md="17">
      <el-card class="box-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <p class="title">T{{ problemInfo.idx }}、{{ problemInfo.title }}</p>
          </div>
        </template>
        <div v-if="isSubmit">
          <div class="submit-language">
            选择语言：
            <el-select v-model="submitLang" placeholder="选择语言" style="width: 160px;">
              <el-option v-for="l in this.langList" :key="l.id" :label="l.des" :value="l.id" />
            </el-select>
          </div>
          <el-divider />
          <monacoEditor :value="code" :language="$store.state.langList[submitLang].lang"
            @update:value="code = $event" />
          <el-divider />
          <div style="text-align: center;">
            <el-button type="primary" @click="submit">
              <el-icon class="el-icon--left">
                <Upload />
              </el-icon>
              确认提交
            </el-button>
          </div>
        </div>
        <ProblemStatement v-show="!isSubmit" :description="problemInfo.description" :samples="samples" />
      </el-card>
    </el-col>
    <el-col class="problem-side-col" :xs="24" :sm="24" :md="7">
      <el-card class="box-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <p class="title" style="font-size: 18px;">题目信息</p>
          </div>
        </template>
        <el-descriptions direction="vertical" :column="1" border>
          <el-descriptions-item label="时间限制"> {{ problemInfo.timeLimit }} ms</el-descriptions-item>
          <el-descriptions-item label="空间限制"> {{ problemInfo.memoryLimit }} MB</el-descriptions-item>
          <el-descriptions-item label="比对方式"> {{ problemInfo.type }} </el-descriptions-item>
          <el-descriptions-item label="出题人">
            <router-link class="rlink" :to="'/user/' + problemInfo.publisherUid">
              {{ problemInfo.publisher }}
            </router-link>
          </el-descriptions-item>
          <el-descriptions-item label="发布时间"> {{ problemInfo.time }} </el-descriptions-item>
        </el-descriptions>
        <el-divider style="margin-top: 20px; margin-bottom: 20px;" />
        <div class="problem-actions">
          <el-button v-if="!this.isSubmit" type="primary" @click="this.isSubmit = true">
            <el-icon class="el-icon--left">
              <Upload />
            </el-icon>
            提交代码
          </el-button>
          <el-button v-if="this.isSubmit" type="success" @click="this.isSubmit = false">
            <el-icon class="el-icon--left">
              <RefreshLeft />
            </el-icon>
            查看题目
          </el-button>
          <el-button type="danger" @click="this.$router.push({
            path: '/contest/' + this.cid,
            query: {
              tab: 'problemList'
            }
          })">
            <el-icon class="el-icon--left">
              <Back />
            </el-icon>
            返回比赛
          </el-button>
          <el-button v-if="$can('contest.manage.any') || $can('problem.view.any')" type="warning" @click="this.$router.push('/problem/' + problemInfo.pid)">
            <el-icon class="el-icon--left">
              <Files />
            </el-icon>
            题库查看
          </el-button>
        </div>
      </el-card>
    </el-col>
  </el-row>
</template>

<script>
import axios from 'axios';
import monacoEditor from '@/components/monacoEditor.vue'
import ProblemStatement from '@/components/problem/ProblemStatement.vue'

export default {
  name: "contestProblemView",
  data() {
    return {
      cid: 0,
      pid: 0,
      submitLang: null,
      langList: [],
      problemInfo: {},
      code: "",
      isSubmit: false
    };
  },
  components: {
    monacoEditor,
    ProblemStatement
  },
  computed: {
    samples() {
      return Array.isArray(this.problemInfo.samples) ? this.problemInfo.samples : [];
    },
  },
  methods: {
    submit() {
      axios.post("/api/contest/submit", {
        cid: this.cid,
        idx: this.idx,
        id: this.problemInfo.id,
        code: this.code,
        lang: this.submitLang
      }).then(res => {
        if (res.status === 200) {
          this.$message.success('提交成功');
          this.isSubmit = false;
          this.code = '';
        }
        else {
          this.$message.error('提交失败' + res.data.message);
          if (res.data.refresh) {
            this.$router.push({
              path: '/contest/' + this.cid,
              query: { tab: 'problemList' }
            });
          }
        }
      });
    }
  },
  async mounted() {
    this.cid = this.$route.params.cid;
    this.idx = this.$route.params.idx;
    await axios.post("/api/contest/getProblemInfo", { cid: this.cid, idx: this.idx }).then(res => {
      if (res.status === 200) {
        this.problemInfo = res.data.data;
        for (let l in this.$store.state.langList) {
          let lid = this.$store.state.langList[l].id;
          if ((1 << lid) & this.problemInfo.lang) {
            this.langList.push(this.$store.state.langList[l]);
            if (!this.submitLang)
              this.submitLang = lid;
          }
        }
      }
      else {
        this.$router.push({
          path: '/contest/' + this.cid,
          query: { tab: 'problemList' }
        });
      }
    });
    document.title = "比赛题目 — " + this.problemInfo.title;
  },
}
</script>

<style scoped>
.contest-problem-page {
  margin: auto;
  max-width: 1500px;
  min-width: 0;
}

.box-card {
  margin: 10px;
  text-align: left;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 35px;
}

.title {
  margin: 0;
  font-size: 25px;
}

@media (max-width: 768px) {
  .box-card {
    margin: 0 0 10px;
  }

  .problem-side-col {
    order: -1;
  }

  .submit-language {
    display: grid;
    grid-template-columns: 1fr;
    gap: 6px;
    margin: 8px 0;
  }

  .submit-language .el-select {
    width: 100% !important;
  }

  .problem-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: center;
  }

  .problem-actions .el-button {
    flex: 1 1 calc(50% - 4px);
    margin-left: 0;
  }

  .title {
    font-size: 20px;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  .card-header {
    height: auto;
    min-height: 35px;
  }

  :deep(.github-markdown-body) {
    padding: 4px 0;
    overflow-wrap: anywhere;
  }
}
</style>
