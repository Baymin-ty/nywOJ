<template>
  <div class="not-found">
    <el-card class="box-card" shadow="hover">
      <el-result icon="info" title="页面不存在" sub-title="链接可能已失效，你可以返回首页或继续浏览题库。">
        <template #extra>
          <el-button @click="$router.push('/')">返回首页</el-button>
          <el-button type="primary" @click="$router.push('/problem')">浏览题库</el-button>
        </template>
      </el-result>
    </el-card>
  </div>
</template>
<script>

export default {

}
</script>

<style scoped>
.not-found {
  text-align: center;
  margin: 0 auto;
  max-width: 500px;
  min-width: 0;
  width: 100%;
}
</style>
