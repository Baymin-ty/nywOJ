<template>
  <div class="user-edit-page ui-card ui-page-card">
    <el-tabs v-model="activeName" class="user-edit-tabs" @tab-change="switchTab" tab-position="left">
      <el-tab-pane name="profile">
        <template #label>
          <el-icon>
            <User />
          </el-icon>
          个人信息
        </template>
        <userProfile ref="profile" />
      </el-tab-pane>
      <el-tab-pane name="security">
        <template #label>
          <el-icon>
            <Lock />
          </el-icon>
          账号安全
        </template>
        <userSecurity />
      </el-tab-pane>
      <el-tab-pane name="session">
        <template #label>
          <el-icon>
            <Guide />
          </el-icon>
          会话管理
        </template>
        <userSession ref="session" />
      </el-tab-pane>
      <el-tab-pane name="audit">
        <template #label>
          <el-icon>
            <Setting />
          </el-icon>
          操作记录
        </template>
        <userAudit ref="audit" />
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script>
import userProfile from './userProfile.vue'
import userSecurity from './userSecurity.vue'
import userAudit from './userAudit.vue'
import userSession from './userSession.vue'

export default {
  name: "userEdit",
  components: {
    userProfile,
    userSecurity,
    userAudit,
    userSession
  },
  data() {
    return {
      activeName: '',
      needUpdate: ['profile', 'session', 'audit']
    }
  },
  methods: {
    switchTab(tab) {
      let url = location.pathname;
      if (tab !== 'main')
        url += ('?tab=' + tab);
      history.state.current = url;
      history.replaceState(history.state, null, url);
      if (this.needUpdate.includes(tab)) {
        this.$nextTick(() => { this.$refs[tab].all(); });
      }
    },
  },
  mounted() {
    this.activeName = this.$route.query.tab || 'profile';
  }
}
</script>

<style scoped>
.user-edit-page {
  max-width: 1000px;
  min-width: 0;
  margin: auto;
}

.el-icon {
  vertical-align: middle;
}

@media (max-width: 768px) {
  .user-edit-page {
    padding: 0;
  }

  .user-edit-tabs {
    display: block;
  }

  .user-edit-tabs :deep(.el-tabs__header.is-left) {
    float: none;
    width: 100%;
    margin: 0 0 14px;
    padding: 4px;
    box-sizing: border-box;
    background: #eef1f5;
    border-radius: 10px;
  }

  .user-edit-tabs :deep(.el-tabs__nav-wrap.is-left) {
    height: auto;
  }

  .user-edit-tabs :deep(.el-tabs__nav-wrap.is-left::after) {
    display: none;
  }

  .user-edit-tabs :deep(.el-tabs__nav-scroll) {
    overflow: visible;
  }

  .user-edit-tabs :deep(.el-tabs__nav.is-left) {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    float: none;
    width: 100%;
    transform: none !important;
  }

  .user-edit-tabs :deep(.el-tabs__item.is-left) {
    justify-content: center;
    height: 34px;
    padding: 0 4px;
    border-radius: 7px;
    color: #606266;
    font-size: 12px;
    white-space: nowrap;
  }

  .user-edit-tabs :deep(.el-tabs__item.is-left .el-icon) {
    display: none;
  }

  .user-edit-tabs :deep(.el-tabs__item.is-left.is-active) {
    color: #2f80ed;
    font-weight: 600;
    background: #fff;
    box-shadow: 0 1px 4px rgba(31, 45, 61, 0.1);
  }

  .user-edit-tabs :deep(.el-tabs__active-bar.is-left) {
    display: none;
  }

  .user-edit-tabs :deep(.el-tabs__content) {
    min-width: 0;
    overflow: visible;
  }
}
</style>
