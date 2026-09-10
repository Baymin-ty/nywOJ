<template>
  <el-row class="stat-page ui-card-grid">
    <el-col :xs="24" :sm="24" :md="12">
      <el-card class="box-card" shadow="hover">
        <template #header>
          <div class="card-header">
            提交统计
          </div>
        </template>
        <div id="submissionStat" ref="submissionStat" :style="{ width: '100%', height: '600px' }" />
      </el-card>
    </el-col>
    <el-col :xs="24" :sm="24" :md="12">
      <el-card class="box-card" shadow="hover">
        <template #header>
          <div class="card-header">
            题解
            <div v-if="canWriteSolution || canManageSolutions" class="solution-actions">
              <el-select v-if="canManageSolutions" v-model="solVisible" size="small" class="sol-visible-select"
                title="题解可见性" @change="setSolVisible">
                <el-option :value="0" label="所有人可见" />
                <el-option :value="1" label="通过后可见" />
              </el-select>
              <el-button-group>
                <el-button v-if="canWriteSolution" type="primary" plain @click="createSolutionDraft">
                  <el-icon class="el-icon--left">
                    <DocumentAdd />
                  </el-icon>
                  写题解
                </el-button>
                <el-button v-if="canManageSolutions" type="success" :disabled="!bindMark.length" @click="bindPaste2Problem">
                  <el-icon class="el-icon--left">
                    <Plus />
                  </el-icon>
                  绑定
                </el-button>
                <el-input v-if="canManageSolutions" v-model="bindMark" style="width: 150px;" placeholder="绑定剪贴板mark"
                  @keyup.enter="bindPaste2Problem" />
              </el-button-group>
            </div>
          </div>
        </template>
        <el-alert v-if="solutionLocked" title="通过本题后可查看题解" type="info" show-icon :closable="false"
          style="margin-bottom: 8px;" />
        <el-table :data="solList" max-height="200px" :header-cell-style="{ textAlign: 'center' }"
          :cell-style="{ textAlign: 'center' }">
          <el-table-column prop="title" label="标题" min-width="40%">
            <template #default="scope">
              <router-link class="rlink" :to="'/paste/' + scope.row.mark">
                {{ scope.row.title }}
              </router-link>
              <el-icon id="hidden" style="vertical-align: -2px;" v-if="!scope.row.isPublic">
                <Hide />
              </el-icon>
            </template>
          </el-table-column>
          <el-table-column prop="name" label="发布者" min-width="25%">
            <template #default="scope">
              <router-link class="rlink" :to="'/user/' + scope.row.uid">
                {{ scope.row.name }}
              </router-link>
            </template>
          </el-table-column>
          <el-table-column prop="time" label="更新时间" min-width="20%" />
          <el-table-column v-if="canManageSolutions" label="操作" min-width="15%">
            <template #default="scope">
              <el-popconfirm confirm-button-text="确认" cancel-button-text="取消" title="确认解绑?"
                @confirm="unbindSol(scope.row.id)">
                <template #reference>
                  <el-button size="small" type="danger" plain>解绑</el-button>
                </template>
              </el-popconfirm>
            </template>
          </el-table-column>
        </el-table>
      </el-card>
      <el-card class="box-card" shadow="hover">
        <template #header>
          <div class="card-header">
            最快提交
          </div>
        </template>
        <el-table class="fastest-table" :data="submissionList" height="auto" :header-cell-style="{ textAlign: 'center' }"
          :cell-style="cellStyle" :row-class-name="tableRowClassName">
          <el-table-column prop="sid" label="#" width="100px" />
          <el-table-column prop="name" label="提交者" width="auto">
            <template #default="scope">
              <router-link class="rlink" :to="'/user/' + scope.row.uid">
                {{ scope.row.name }}
              </router-link>
            </template>
          </el-table-column>
          <el-table-column prop="codeLength" label="语言 / 代码长度" width="175px">
            <template #default="scope">
              <span v-if="scope.row.lang == null">答案 / {{ scope.row.codeLength }} B</span>
              <span v-else>{{ $store.state.langList[scope.row.lang].des }} / {{ scope.row.codeLength }} B </span>
            </template>
          </el-table-column>
          <el-table-column prop="judgeResult" label="总用时" width="100px">
            <template #default="scope">
              <router-link class="rlink" :to="submissionPath(scope.row)">
                {{ scope.row.time }} ms
              </router-link>
            </template>
          </el-table-column>
          <el-table-column prop="judgeResult" label="内存" width="100px">
            <template #default="scope">
              <span> {{ scope.row.memory }} </span>
            </template>
          </el-table-column>
          <el-table-column prop="machine" label="评测机" width="120px" class-name="hide-on-mobile"
            label-class-name="hide-on-mobile" />
        </el-table>
      </el-card>
    </el-col>
  </el-row>
</template>

<script>
import axios from 'axios';
import chart from '@/chart/myChart'
import { resColor } from '@/assets/common'

export default {
  name: "problemStat",
  computed: {
    canManageSolutions() {
      return !!(this.auth && this.auth.solutionManage);
    },
  },
  data() {
    return {
      pid: 0,
      submissionList: [],
      solList: [],
      auth: { view: false, manage: false, solutionManage: false },
      solutionLocked: false,
      canWriteSolution: false,
      accepted: false,
      solVisible: 0,
      bindMark: '',
      submissionChart: null,
      resizeFrame: null,
      isUnmounting: false,
      submissionOption: {
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' }
        },
        legend: {
          show: true,
          left: 'center',
          top: 'top'
        },
        grid: {
          left: '3%',
          right: '3%',
          bottom: '4%',
          containLabel: true
        },
        xAxis: {
          type: 'category',
          data: [],
          axisLabel: {
            fontSize: 15
          }
        },
        yAxis: {
          type: 'value',
          axisLabel: {
            fontSize: 15
          }
        },
        series: []
      }
    }
  },
  methods: {
    tableRowClassName(obj) {
      return (obj.row.cid ? 'warning' : '');
    },
    submissionPath(row) {
      return row.cid
        ? { path: `/submission/${row.sid}`, query: { isContest: true } }
        : `/submission/${row.sid}`;
    },
    resizeChart() {
      if (this.isUnmounting) return;
      if (this.resizeFrame) cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame = requestAnimationFrame(() => {
        this.resizeFrame = null;
        const instance = this.submissionChart;
        const container = this.$refs.submissionStat;
        if (!instance || !container || !container.isConnected || container.clientWidth <= 0 || container.clientHeight <= 0)
          return;
        if (typeof instance.isDisposed === 'function' && instance.isDisposed()) return;
        try {
          instance.resize({ animation: { duration: 0 } });
        } catch (_) {
          // A route change can dispose ECharts between a resize event and RAF.
        }
      });
    },
    cellStyle({ row, columnIndex }) {
      let style = {};
      style['textAlign'] = 'center';
      if (columnIndex === 3) {
        style['font-weight'] = 500;
        style['color'] = resColor[row.judgeResult];
      }
      return style;
    },
    getSubmissionBar() {
      axios.post('/api/problem/getProblemStat', { pid: this.pid }).then(res => {
        if (res.status === 200) {
          let scoreMap = new Map(), resMap = new Map(), colorKeys = Object.keys(resColor);
          for (let i of res.data.stat) {
            if (!scoreMap.has(i.score)) {
              scoreMap.set(i.score, this.submissionOption.xAxis.data.length);
              this.submissionOption.xAxis.data.push(i.score)
            }
          }
          for (let i of res.data.stat) {
            if (!resMap.has(i.judgeResult)) {
              resMap.set(i.judgeResult, this.submissionOption.series.length)
              this.submissionOption.series.push({
                name: i.judgeResult,
                type: 'bar',
                stack: 'total',
                color: resColor[i.judgeResult],
                label: {
                  show: true,
                  position: 'inside',
                  color: 'white',
                  fontSize: 15,
                  formatter: (params) => {
                    return params.value > 0 ? params.value : '';
                  }
                },
                emphasis: { focus: 'series' },
                data: new Array(scoreMap.size).fill(0)
              })
            }
          }
          for (let i of res.data.stat)
            this.submissionOption.series[resMap.get(i.judgeResult)].data[scoreMap.get(i.score)] = i.cnt;
          const container = this.$refs.submissionStat;
          if (this.isUnmounting || !container || !container.isConnected) return;
          if (this.submissionChart) this.submissionChart.dispose();
          this.submissionChart = chart.init(container);
          this.submissionChart.setOption(this.submissionOption);
          this.submissionChart.on('click', (params) => {
            if (params.componentType === 'series') {
              let score = params.name;
              let judgeResult = params.seriesName;
              this.$router.push({ path: '/submission', query: { pid: this.pid, score: score, res: colorKeys.indexOf(judgeResult), queryAll: true } });
            }
          });
        } else {
          this.$message.error(res.data.message);
        }
      });
    },
    getFastestSubmission() {
      axios.post('/api/problem/getProblemFastestSubmission', { pid: this.pid }).then(res => {
        if (res.status === 200) {
          this.submissionList = res.data.data;
        } else {
          this.$message.error(res.data.message);
        }
      });
    },
    getAuth() {
      axios.post('/api/problem/getProblemAuth', { pid: this.pid }).then(res => {
        if (res.status === 200) {
          this.auth = res.data.data || { view: false, manage: false, solutionManage: false };
        }
      });
    },
    bindPaste2Problem() {
      axios.post('/api/problem/bindPaste2Problem', {
        pid: this.pid,
        mark: this.bindMark
      }).then(res => {
        if (res.status === 200) {
          this.$message.success('绑定剪贴板成功');
          this.bindMark = '';
        }
        else {
          this.$message.error(res.data.message);
        }
        this.getSol();
      });
    },
    getSol() {
      axios.post('/api/problem/getProblemSol', { pid: this.pid }).then(res => {
        if (res.status === 200) {
          this.solList = res.data.data;
          this.solutionLocked = !!res.data.locked;
          this.canWriteSolution = !!res.data.canWrite;
          this.accepted = !!res.data.accepted;
          this.solVisible = res.data.solVisible || 0;
        } else {
          this.$message.error(res.data.message);
        }
      });
    },
    setSolVisible(mode) {
      axios.post('/api/problem/setSolutionVisibility', { pid: this.pid, mode }).then(res => {
        if (res.status === 200) {
          this.$message.success(mode ? '题解已设为「通过后可见」' : '题解已设为「所有人可见」');
          this.getSol();
        } else {
          this.solVisible = mode ? 0 : 1;
          this.$message.error(res.data.message || '设置失败');
        }
      }).catch(err => {
        this.solVisible = mode ? 0 : 1;
        this.$message.error('设置失败' + err.message);
      });
    },
    createSolutionDraft() {
      axios.post('/api/problem/createSolutionDraft', { pid: this.pid }).then(res => {
        if (res.status === 200 && res.data.mark) {
          this.$message.success('题解草稿已创建');
          this.$router.push('/paste/edit/' + res.data.mark);
        } else {
          this.$message.error(res.data.message || '创建题解草稿失败');
        }
      }).catch(err => {
        this.$message.error('创建题解草稿失败' + err.message);
      });
    },
    unbindSol(id) {
      axios.post('/api/problem/unbindSol', {
        id: id,
      }).then(res => {
        if (res.status === 200) {
          this.$message.success('解除绑定成功');
          this.bindMark = '';
        }
        else {
          this.$message.error(res.data.message);
        }
        this.getSol();
      });
    }
  },
  mounted() {
    this.isUnmounting = false;
    this.pid = this.$route.params.pid;
    this.getAuth();
    this.getSubmissionBar();
    this.getFastestSubmission();
    this.getSol();
    window.addEventListener('resize', this.resizeChart);
  },
  beforeUnmount() {
    this.isUnmounting = true;
    window.removeEventListener('resize', this.resizeChart);
    if (this.resizeFrame) {
      cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame = null;
    }
    if (this.submissionChart) {
      try {
        if (typeof this.submissionChart.isDisposed !== 'function' || !this.submissionChart.isDisposed())
          this.submissionChart.dispose();
      } catch (_) {
        // The instance may already have been disposed during route teardown.
      }
      this.submissionChart = null;
    }
  }
}
</script>

<style scoped>
.box-card {
  margin: 10px;
  text-align: left;
}

.stat-page {
  margin: auto;
  max-width: 1400px;
  min-width: 0;
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  height: 20px;
}

:deep(.el-card__body) {
  padding-top: 8px;
}

.solution-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sol-visible-select {
  width: 124px;
}

@media (max-width: 768px) {
  .box-card {
    margin: 0 0 10px;
  }

  .card-header {
    justify-content: flex-start;
    height: auto;
    min-height: 20px;
    flex-wrap: wrap;
    gap: 8px;
  }

  .solution-actions {
    width: 100%;
    justify-content: flex-start;
    flex-wrap: wrap;
  }

  .solution-actions :deep(.el-button-group) {
    display: flex;
    max-width: 100%;
    flex-wrap: wrap;
  }

  #submissionStat {
    height: 340px !important;
  }

  .fastest-table {
    max-width: 100%;
  }
}
</style>
