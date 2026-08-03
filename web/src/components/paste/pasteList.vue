<template>
  <div class="paste-list-page">
    <el-card class="box-card" shadow="hover">
      <template #header>
        <div class="card-header">
          剪贴板列表
          <el-pagination @current-change="handleCurrentChange" :current-page="currentPage" :page-size="20"
            layout="total, prev, pager, next" :total="total"></el-pagination>
          <el-button-group>
            <el-popconfirm confirm-button-text="确认" cancel-button-text="取消" title="确认添加剪贴板?" @confirm="addPaste">
              <template #reference>
                <el-button type="success">
                  <el-icon class="el-icon--left">
                    <DocumentAdd />
                  </el-icon>
                  添加剪贴板
                </el-button>
              </template>
            </el-popconfirm>
            <el-button type="primary" @click="all">
              <el-icon class="el-icon--left">
                <Refresh />
              </el-icon>
              刷新
            </el-button>
          </el-button-group>
        </div>
      </template>
      <el-table class="desktop-paste-table" :data="pasteList" height="600px" :header-cell-style="{ textAlign: 'center' }"
        :cell-style="{ textAlign: 'center' }" v-loading="!finished">
        <el-table-column prop="id" label="#" width="120px" />
        <el-table-column prop="mark" label="mark" width="150px" />
        <el-table-column prop="title" label="标题" width="auto">
          <template #default="scope">
            <router-link class="rlink" :to="'/paste/' + scope.row.mark">
              {{ scope.row.title }}
            </router-link>
            <el-icon id="hidden" v-if="!scope.row.isPublic">
              <Hide />
            </el-icon>
          </template>
        </el-table-column>
        <el-table-column prop="time" label="发布时间" width="200px" />
        <el-table-column prop="publisher" label="发布人" width="200px">
          <template #default="scope">
            <router-link class="rlink" :to="'/user/' + scope.row.uid">
              {{ scope.row.publisher }}
            </router-link>
          </template>
        </el-table-column>
      </el-table>

      <div class="mobile-paste-list" v-loading="!finished">
        <router-link
          v-for="paste in pasteList"
          :key="paste.id"
          class="mobile-paste-card"
          :to="'/paste/' + paste.mark"
        >
          <div class="mobile-paste-head">
            <span class="mobile-paste-id">#{{ paste.id }}</span>
            <strong>{{ paste.title || '未命名剪贴板' }}</strong>
            <el-icon v-if="!paste.isPublic" class="mobile-paste-private"><Hide /></el-icon>
          </div>
          <div class="mobile-paste-mark">{{ paste.mark }}</div>
          <div class="mobile-paste-meta">
            <span>{{ paste.publisher || '未知用户' }}</span>
            <span>{{ paste.time }}</span>
          </div>
        </router-link>
        <el-empty v-if="finished && !pasteList.length" description="暂无剪贴板" />
      </div>
    </el-card>
  </div>
</template>

<script>
import axios from "axios"
import qs from 'qs'

export default {
  name: 'pasteList',
  data() {
    return {
      pasteList: [],
      total: 0,
      currentPage: 1,
      finished: false,
      uid: null,
    }
  },
  methods: {
    all() {
      this.finished = false;
      let param = {}, url = location.pathname;
      if (this.uid) param.uid = this.uid;
      if (this.currentPage > 1)
        param.pageId = this.currentPage;
      let nurl = qs.stringify(param);
      if (nurl) url += ('?' + nurl);
      history.state.current = url;
      history.replaceState(history.state, null, url);
      axios.post('/api/common/getPasteList', {
        pageId: this.currentPage,
        uid: this.uid,
      }).then(res => {
        this.pasteList = res.data.data;
        this.total = res.data.total;
        this.finished = true;
      }).catch(err => {
        this.$message.error('获取剪贴板列表失败' + err.message);
      });
    },
    handleCurrentChange(val) {
      this.currentPage = val;
      this.all();
    },
    addPaste() {
      axios.post('/api/common/addPaste').then(res => {
        if (res.status === 200) {
          this.$router.push('/paste/edit/' + res.data.mark);
        } else {
          this.$message.error('添加剪贴板失败' + res.data.message);
        }
      });
    }
  },
  mounted() {
    if (this.$route.query.uid) this.uid = this.$route.query.uid;
    if (this.$route.query.pageId) this.currentPage = this.$route.query.pageId;
    this.all();
  }
}
</script>

<!-- Add "scoped" attribute to limit CSS to this component only -->
<style scoped>
.paste-list-page {
  max-width: 1200px;
  margin: 0 auto;
  text-align: center;
  min-width: 0;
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

.mobile-paste-list {
  display: none;
}

@media (max-width: 768px) {
  .box-card {
    margin: 0;
  }

  .card-header {
    height: auto;
    justify-content: center;
    flex-wrap: wrap;
    gap: 10px;
  }

  .card-header :deep(.el-pagination) {
    width: 100%;
    justify-content: center;
  }

  .card-header .el-button {
    min-height: 32px;
    padding-inline: 10px;
  }

  .desktop-paste-table {
    display: none;
  }

  .mobile-paste-list {
    display: grid;
    gap: 9px;
    min-height: 80px;
    text-align: left;
  }

  .mobile-paste-card {
    display: block;
    padding: 12px;
    border: 1px solid #e7eaf0;
    border-radius: 10px;
    background: #fff;
    color: inherit;
    text-decoration: none;
  }

  .mobile-paste-head {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
  }

  .mobile-paste-head strong {
    overflow: hidden;
    color: #303133;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mobile-paste-id,
  .mobile-paste-mark,
  .mobile-paste-meta {
    color: #909399;
    font-size: 12px;
  }

  .mobile-paste-private {
    color: #e6a23c;
  }

  .mobile-paste-mark {
    margin: 7px 0 10px;
    overflow: hidden;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mobile-paste-meta {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding-top: 9px;
    border-top: 1px solid #f0f2f5;
  }
}
</style>
