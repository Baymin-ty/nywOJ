<template>
  <el-row class="paste-page ui-card-grid">
    <el-col :span="24">
      <el-card class="box-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <p class="title">
              {{ paste.title }}
              <el-tag :type="paste.isPublic ? 'primary' : 'danger'">{{ paste.isPublic ? '公开' : '私有' }}</el-tag>
            </p>
            <div class="subtitle">
              <span>
                发布者: <router-link class="rlink" :to="'/user/' + paste.uid">{{ paste.paster }}</router-link>
              </span>
              <span style="margin-left: 10px;">
                更改时间: <span class="time"> {{ paste.time }}</span>
              </span>
            </div>
            <div style="float: right;">
              <el-button-group v-if="$can('paste.edit.any') || this.$store.state.uid === paste.uid" style="">
                <el-popconfirm confirm-button-text="确认" cancel-button-text="取消" title="确认删除剪贴板?" @confirm="delPaste">
                  <template #reference>
                    <el-button type="warning">
                      <el-icon class="el-icon--left">
                        <Delete />
                      </el-icon>
                      删除剪贴板
                    </el-button>
                  </template>
                </el-popconfirm>
                <el-button type="danger" style="float: right;" @click="this.$router.push('/paste/edit/' + paste.mark)">
                  <el-icon class="el-icon--left">
                    <Edit />
                  </el-icon>
                  编辑剪贴板
                </el-button>
              </el-button-group>
            </div>
          </div>
        </template>
        <v-md-preview :text="paste.content"> </v-md-preview>
      </el-card>
    </el-col>
  </el-row>
</template>

<script>
import axios from 'axios';

export default {
  name: "pasteView",
  data() {
    return {
      mark: '',
      paste: {},
    }
  },
  methods: {
    async all() {
      await axios.post('/api/common/getPaste', { mark: this.mark }).then(res => {
        if (res.status === 200) {
          this.paste = res.data.data
        }
        else {
          this.$message.error('获取剪贴板失败' + res.data.message);
        }
      });
      document.title = "剪贴板 — " + this.paste.title;
    },
    delPaste() {
      axios.post('/api/common/delPaste', { mark: this.mark }).then(res => {
        if (res.status === 200) {
          this.$message.success('删除成功');
          this.$router.push('/paste');
        } else {
          this.$message.error('删除失败' + res.data.message);
        }
      });
    }
  },
  async mounted() {
    this.mark = this.$route.params.mark;
    this.all();
  }
}
</script>

<style scoped>
.paste-page {
  margin: auto;
  max-width: 1500px;
  min-width: 0;
}

.box-card {
  margin: 10px;
  text-align: left;
}

.title {
  text-align: center;
  margin: 5px;
  font-size: 30px;
}

.subtitle {
  text-align: center;
  padding: 8px;
}

.time {
  font-size: 12px;
  color: #708090;
}

@media (max-width: 768px) {
  .box-card {
    margin: 0;
  }

  .card-header {
    display: flex;
    align-items: center;
    flex-direction: column;
    gap: 8px;
  }

  .title {
    font-size: 22px;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  .subtitle {
    display: flex;
    align-items: center;
    flex-direction: column;
    gap: 4px;
  }

  .subtitle span {
    margin-left: 0 !important;
  }

  .card-header :deep(.el-button-group) {
    display: flex;
    float: none !important;
    width: 100%;
  }

  .card-header :deep(.el-button-group .el-button) {
    flex: 1;
  }

  :deep(.github-markdown-body) {
    padding: 4px 0;
    overflow-wrap: anywhere;
  }
}
</style>
