<template>
  <div class="rabbit-page">
    <el-row>
      <el-col :xs="24" :sm="24" :md="9">
        <el-card class="box-card" shadow="hover" style="text-align: center;">
          <template #header>
            <div class="card-header">
              Tiddar (uid: {{ this.uid }} 用户名: {{ this.name }})
            </div>
          </template>
          <el-button class="rabbit-button" @click="add()" round :disabled="!finished">
            <img class="round" :alt="pic[opt].name" :src="pic[opt].loc">
          </el-button>
          <h1 class="rainbow" style="font-size: 35px;">
            <button type="button" class="rabbit-cycle" @click="opt = (opt + 1) % tot">
              你点了兔兔 {{ cnt }} 下
            </button>
          </h1>
        </el-card>
      </el-col>
      <el-col :xs="24" :sm="24" :md="15">
        <el-card class="box-card" shadow="hover">
          <template #header>
            <div class="card-header">
              点可爱兔兔，测可爱列表
              <el-button type="primary" :disabled="!finished" @click="all">
                <el-icon class="el-icon--left">
                  <Refresh />
                </el-icon>
                更新信息
              </el-button>
            </div>
          </template>
          <el-table class="mobile-scroll-table" v-loading="!finished" :data="info" height="600px" :row-class-name="tableRowClassName"
            :cell-style="cellStyle" :header-cell-style="{ textAlign: 'center' }">
            <el-table-column prop="id" label="#" min-width="13%" />
            <el-table-column prop="time" label="点击时间" min-width="25%" />
            <el-table-column prop="name" label="用户名" min-width="17%">
              <template #default="scope">
                <router-link class="rlink" :to="'/user/' + scope.row.uid">
                  {{ scope.row.name }}
                </router-link>
              </template>
            </el-table-column>
            <el-table-column prop="ip" label="IP" min-width="20%" />
            <el-table-column prop="iploc" label="IP属地" min-width="25%" />
          </el-table>
        </el-card>
      </el-col>
    </el-row>
  </div>
</template>

<script>
import axios from 'axios'
import { getNameColor } from '@/assets/common'

export default {
  name: 'cuteRabbit',
  data() {
    return {
      cnt: "/",
      finished: 0,
      info: [],
      uid: 0,
      name: "请登录",
      ok: true,
      opt: 0,
      tot: 4,
      pic: [
        {
          name: '兔兔',
          loc: require('@/assets/rabbit.jpg')
        },
        {
          name: '兔兔(拟人)',
          loc: require('@/assets/nrabbit.jpg')
        },
        {
          name: '龙龙',
          loc: require('@/assets/longlong.jpg')
        },
        {
          name: '蛇蛇',
          loc: require('@/assets/serpent.jpg')
        }
      ]
    }
  },
  methods: {
    all() {
      this.finished = 0;
      axios.post('/api/rabbit/all').then(res => {
        this.info = res.data.data;
        this.finished = 1;
      }).catch(err => {
        this.$message.error('获取列表信息失败' + err.message);
        this.finished = 1;
      });
    },
    getCnt() {
      if (!this.uid) return;
      axios.post('/api/rabbit/getClickCnt').then(res => {
        this.cnt = res.data.clickCnt;
      }).catch(err => {
        this.$message.error('获取个人点击数失败' + err.message);
      });
    },
    async add() {
      if (!this.uid) {
        this.$message.error('请先登录');
        return;
      }
      await axios.post('/api/rabbit/add').then(res => {
        if (res.status === 200) {
          this.$message.success({ message: '添加点击信息成功', duration: 800 });
          this.all();
          this.getCnt();
        } else {
          this.$message.error('添加点击信息失败' + res.data.message);
        }
      }).catch(err => {
        this.$message.error('添加点击信息失败' + err.message);
      });
    },
    tableRowClassName(obj) {
      return (obj.row.uid === this.uid ? 'success' : '');
    },
    cellStyle({ row, columnIndex }) {
      let style = {};
      style['textAlign'] = 'center';
      if (columnIndex === 2) {
        style['font-weight'] = 500;
        style['color'] = getNameColor(row.isStaff, row.clickCnt);
        if (style['color'] === '#8e44ad')
          style['font-weight'] = 900;
      }
      return style;
    }
  },
  mounted() {
    this.uid = this.$store.state.uid;
    this.name = this.uid ? this.$store.state.name : "请登录";
    this.getCnt();
    this.all();
  },
}
</script>

<!-- Add "scoped" attribute to limit CSS to this component only -->
<style scoped>
.rabbit-page {
  max-width: 1500px;
  min-width: 0;
  margin: auto;
}

.rabbit-button {
  width: 350px;
  max-width: 100%;
  height: 500px;
}

.round {
  height: 480px;
  max-width: 100%;
  border-radius: 15px;
  object-fit: contain;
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

.rabbit-cycle {
  min-height: 44px;
  padding: 4px 8px;
  color: inherit;
  font: inherit;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 6px;
}

.rabbit-cycle:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 2px;
}

a {
  color: #2d8cf0 !important;
  background: 0 0;
  text-decoration: none;
  outline: 0;
  cursor: pointer;
  font-weight: 500;
}

@media (max-width: 768px) {
  .box-card {
    margin: 0 0 10px;
  }

  .rabbit-button {
    width: 100%;
    height: auto;
    min-height: 0;
    padding: 10px;
  }

  .round {
    width: 100%;
    height: auto;
    max-height: 420px;
  }

  .card-header {
    height: auto;
    min-height: 24px;
    flex-wrap: wrap;
    gap: 8px;
  }

  .card-header :deep(.el-button) {
    min-height: 44px;
  }

  .rainbow {
    font-size: 26px !important;
    line-height: 1.35;
  }
}
</style>
