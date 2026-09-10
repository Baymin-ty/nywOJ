<template>
  <el-row class="announcement-page ui-card-grid">
    <el-col :span="24">
      <el-card class="box-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <p class="title">
              标题：<el-input v-model="announcementInfo.title" style="width: 200px;" />
              权重：<el-input v-model="announcementInfo.weight" style="width: 80px;" />
            </p>
            <p class="time">{{ announcementInfo.time }}</p>
            <el-button-group style="float: right;">
              <el-button type="danger" @click="updateAnnouncement">更新公告</el-button>
              <el-button type="primary"
                @click="this.$router.push('/announcement/' + announcementInfo.aid)">返回公告</el-button>
            </el-button-group>
          </div>
        </template>
        <v-md-editor height="600px"
          left-toolbar="undo redo clear | h bold italic strikethrough quote | ul ol table hr | link image code"
          v-model="announcementInfo.description"></v-md-editor>
      </el-card>
    </el-col>
  </el-row>
</template>

<script>
import axios from 'axios';

export default {
  name: "announcementView",
  data() {
    return {
      aid: 0,
      announcementInfo: {},
    }
  },
  methods: {
    updateAnnouncement() {
      axios.post('/api/admin/updateAnnouncement', {
        aid: this.announcementInfo.aid,
        info: this.announcementInfo
      }).then(res => {
        if (res.status === 200)
          this.$message.success('更新公告成功');
        else
          this.$message.error(res.data.message);
        this.all();
      })
    },
    all() {
      axios.post('/api/common/getAnnouncementInfo', { aid: this.aid }).then(res => {
        if (res.status === 200)
          this.announcementInfo = res.data.data
        else
          this.$message.error('获取公告失败');
      });
    }
  },
  mounted() {
    if (!this.$can('announcement.manage')) {
      this.$router.push('/announcement/' + this.$route.params.aid);
    }
    this.aid = this.$route.params.aid;
    this.all();
    document.title = "编辑公告";
  }
}
</script>

<style scoped>
.announcement-page {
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
  font-size: 15px;
}

.time {
  text-align: center;
  margin: 0;
  font-size: 12px;
  color: #708090;
}

@media (max-width: 768px) {
  .box-card {
    margin: 0;
  }

  .card-header,
  .title {
    display: flex;
    align-items: stretch;
    flex-direction: column;
    gap: 8px;
  }

  .title :deep(.el-input) {
    width: 100% !important;
  }

  .card-header :deep(.el-button-group) {
    display: flex;
    float: none !important;
    width: 100%;
  }

  .card-header :deep(.el-button-group .el-button) {
    flex: 1;
  }

  :deep(.v-md-editor) {
    min-width: 0;
  }
}
</style>
