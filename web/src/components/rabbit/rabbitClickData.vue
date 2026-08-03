<template>
  <div class="rabbit-data-page">
    <el-card class="box-card" shadow="hover">
      <template #header>
        <div class="card-header">
          点击数统计
        </div>
      </template>
      <div id="clickCnt" ref="clickCnt" style="max-width:1000px; margin: 0 auto;" :style="{ width: '100%', height: '300px' }"></div>
      <div id="userCnt" ref="userCnt" style="max-width:1000px; margin: 0 auto;" :style="{ width: '100%', height: '300px' }"></div>
    </el-card>
  </div>
</template>

<script>
import axios from "axios"
import chart from '@/chart/myChart'

export default {
  name: 'rabbitClickData',
  data() {
    return {
      date: [],
      clickCnt: [],
      userCnt: [],
      clickChart: null,
      userChart: null,
      resizeFrame: null,
      isUnmounting: false,
    }
  },
  methods: {
    resizeCharts() {
      if (this.isUnmounting) return;
      if (this.resizeFrame) cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame = requestAnimationFrame(() => {
        this.resizeFrame = null;
        if (this.isUnmounting) return;
        [this.clickChart, this.userChart].forEach((instance) => {
          if (!instance || (instance.isDisposed && instance.isDisposed())) return;
          const dom = instance.getDom && instance.getDom();
          if (!dom || !dom.isConnected || !dom.offsetWidth || !dom.offsetHeight) return;
          try {
            instance.resize({ animation: { duration: 0 } });
          } catch (_) {
            // A route change or viewport rotation can invalidate an ECharts
            // layout between frames. The next visible resize will retry.
          }
        });
      });
    },
  },
  async mounted() {
    await axios.post('/api/rabbit/getClickData').then(res => {
      if (res.status === 200) {
        for (let i = 0; i < res.data.data.length; i++) {
          this.date[i] = res.data.data[i].date;
          this.clickCnt[i] = res.data.data[i].clickCnt;
          this.userCnt[i] = res.data.data[i].userCnt;
        }
      } else this.$message.error(res.data.message);
    }).catch(err => {
      this.$message.error('获取统计信息失败' + err.message);
    });
    if (this.isUnmounting || !this.$refs.clickCnt || !this.$refs.userCnt) return;
    this.clickChart = chart.init(this.$refs.clickCnt);
    this.clickChart.setOption({
      grid: {
        left: 10,
        top: 60,
        right: 10,
        bottom: 50,
        containLabel: true
      },
      title: {
        show: true,
        text: '每日点击总次数',
        left: 'center',
        top: 'top'
      },
      xAxis: {
        type: 'category',
        data: this.date,
        axisLine: {
          show: true
        },
      },
      yAxis: {
        type: 'value',
      },
      tooltip: {
        show: true,
        trigger: 'axis',
        axisPointer: {
          type: 'shadow'
        }
      },
      series: [
        {
          name: '总次数',
          type: 'bar',
          color: '#5470c6',
          barWidth: '60%',
          label: {
            show: true,
            position: 'top'
          },
          data: this.clickCnt
        },
      ]
    });
    this.userChart = chart.init(this.$refs.userCnt);
    this.userChart.setOption({
      grid: {
        left: 10,
        top: 60,
        right: 10,
        bottom: 50,
        containLabel: true
      },
      title: {
        show: true,
        text: '每日点击用户数',
        left: 'center',
        top: 'top'
      },
      xAxis: {
        type: 'category',
        data: this.date,
        axisLine: {
          show: true
        },
      },
      yAxis: {
        type: 'value',
      },
      tooltip: {
        show: true,
        trigger: 'axis',
        axisPointer: {
          type: 'shadow'
        }
      },
      series: [
        {
          name: '用户数',
          type: 'bar',
          color: 'green',
          barWidth: '60%',
          label: {
            show: true,
            position: 'top'
          },
          data: this.userCnt
        }
      ]
    });
    window.addEventListener('resize', this.resizeCharts);
  },
  beforeUnmount() {
    this.isUnmounting = true;
    window.removeEventListener('resize', this.resizeCharts);
    if (this.resizeFrame) cancelAnimationFrame(this.resizeFrame);
    this.resizeFrame = null;
    if (this.clickChart && (!this.clickChart.isDisposed || !this.clickChart.isDisposed())) this.clickChart.dispose();
    if (this.userChart && (!this.userChart.isDisposed || !this.userChart.isDisposed())) this.userChart.dispose();
    this.clickChart = null;
    this.userChart = null;
  },
}
</script>

<!-- Add "scoped" attribute to limit CSS to this component only -->
<style scoped>
.rabbit-data-page {
  max-width: 1200px;
  min-width: 0;
  margin: 0 auto;
  text-align: center;
}

.box-card {
  margin: 10px;
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  height: 20px;
}

@media (max-width: 768px) {
  .box-card {
    margin: 0;
  }

  :deep(.el-card__body) {
    padding-inline: 10px;
  }

  #clickCnt,
  #userCnt {
    height: 260px !important;
  }
}
</style>
