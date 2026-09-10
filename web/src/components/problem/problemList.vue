<template>
  <div class="problem-page ui-list-page ui-card ui-page-card">
    <div class="sub-header ui-page-header">
      <span class="sub-title">题目列表</span>
      <el-pagination @current-change="handleCurrentChange" :current-page="currentPage" :page-size="20"
        layout="total, prev, pager, next" :total="total"></el-pagination>
      <el-button-group>
        <el-button v-if="$can('problem.create')" type="warning" plain :loading="importLoading"
          @click="selectProblemPackage">
          <el-icon class="el-icon--left">
            <Upload />
          </el-icon>
          导入题目
        </el-button>
        <el-popconfirm v-if="$can('problem.create')" confirm-button-text="确认" cancel-button-text="取消" title="确认添加题目?"
          @confirm="addProblem">
          <template #reference>
            <el-button type="success">
              <el-icon class="el-icon--left">
                <Plus />
              </el-icon>
              添加题目
            </el-button>
          </template>
        </el-popconfirm>
        <el-button plain :loading="!finished" @click="all">
          <el-icon class="el-icon--left">
            <Refresh />
          </el-icon>
          刷新
        </el-button>
      </el-button-group>
      <input ref="problemPackageInput" class="package-file-input" type="file" accept=".zip,application/zip"
        @change="previewProblemPackage" />
    </div>
    <div class="filter-row ui-filter-bar">
        <el-form :inline="true" :model="filter">
          <el-form-item>
            <el-input v-model="pid" type="text" inputmode="numeric" aria-label="输入题号后按回车跳转" placeholder="题号 ↵" style="width: 110px;"
              @keyup.enter="openProblem" />
          </el-form-item>
          <el-form-item>
            <el-input v-model="filter.name" type="text" clearable aria-label="搜索题目标题或内容" placeholder="搜索题目标题或内容" style="width: 220px;" @keyup.enter="applyFilters" @clear="applyFilters" />
          </el-form-item>
          <el-form-item>
            <el-select v-model="filter.publisherUid" filterable clearable placeholder="出题人" style="width: 160px;"
              @change="applyFilters">
              <el-option v-for="p in publisherList" :key="p.publisher" :label="p.name" :value="p.publisher" />
            </el-select>
          </el-form-item>
          <el-form-item>
            <el-select v-model="filter.level" placeholder="难度评级" style="width: 120px;" @change="applyFilters">
              <el-option v-for="it in levels" :key="it.index" :label="it.label" :value="it.index" />
            </el-select>
          </el-form-item>
          <el-form-item>
            <el-select v-model="filter.tags" multiple filterable clearable placeholder="题目标签" style="width: 300px;"
              @change="applyFilters">
              <el-option v-for="tag in tagList" :key="tag" :label="tag" :value="tag">
                <el-tag type="info" :color="getTagColor(tag)">
                  <span class="tag-text">{{ tag }} </span>
                </el-tag>
              </el-option>
            </el-select>
          </el-form-item>
        </el-form>
        <el-button-group class="filter-actions">
          <el-button type="primary" :loading="!finished" @click="applyFilters">
            搜索题目
          </el-button>
          <el-button @click="clear">
            重置筛选
          </el-button>
        </el-button-group>
      </div>
      <el-table class="desktop-problem-table" :data="problemList" :header-cell-style="{ textAlign: 'center' }" :cell-style="cellStyle"
        empty-text="暂无题目" v-loading="!finished">
        <el-table-column prop="pid" label="#" width="100px" />
        <el-table-column prop="title" width="auto">
          <template #header>
            <div class="title-container">
              <div class="title-left">标题</div>
              <div class="tags-right">
                <el-button plain size="small" round @click="switchTag">
                  {{ tagVisible ? '隐藏标签' : '显示标签' }}
                </el-button>
              </div>
            </div>
          </template>
          <template #default="scope">
            <div class="title-container">
              <div class="title-left">
                <router-link class="rlink" :to="'/problem/' + scope.row.pid">
                  {{ scope.row.title }}
                </router-link>
                <el-icon id="hidden" v-if="!scope.row.isPublic">
                  <Hide />
                </el-icon>
              </div>
              <div class="tags-right">
                <el-tag v-show="tagVisible" type="info" v-for="tag in scope.row.tags" :key="tag"
                  :color="getTagColor(tag)" @click="queryTag(tag)">
                  <span class="tag-text">{{ tag }} </span>
                </el-tag>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="level" label="难度评级" width="150px">
          <template #default="scope">
            <el-button size="small" :color="levels[scope.row.level]?.color ?? '#BFBFBF'" :dark="true"
              @click="filter.level = scope.row.level, applyFilters()">
              <span class="tag-text"> {{ levels[scope.row.level]?.label ?? '未知难度' }} </span>
            </el-button>
          </template>
        </el-table-column>
        <el-table-column prop="status" label="AC / 提交" width="140px">
          <template #default="scope">
            <div class="ac-cell">
              <span class="ac-count">{{ scope.row.acCnt }} / {{ scope.row.submitCnt }}</span>
              <el-progress :percentage="acRate(scope.row)" :stroke-width="5" :show-text="false"
                :color="acRateColor(scope.row)" />
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="time" label="发布时间" width="120px" />
        <el-table-column prop="publisher" label="出题人" width="160px">
          <template #default="scope">
            <router-link class="rlink" :to="'/user/' + scope.row.publisherUid">
              {{ scope.row.publisher }}
            </router-link>
          </template>
        </el-table-column>
      </el-table>

      <div class="mobile-problem-list" v-loading="!finished">
        <el-empty v-if="finished && problemList.length === 0" description="暂无题目" :image-size="64" />
        <article v-for="problem in problemList" :key="problem.pid" class="mobile-problem-card">
          <div class="mobile-problem-head">
            <span class="mobile-problem-id">#{{ problem.pid }}</span>
            <router-link class="rlink mobile-problem-title" :to="'/problem/' + problem.pid">
              {{ problem.title }}
            </router-link>
            <el-icon v-if="!problem.isPublic" class="mobile-private-icon"><Hide /></el-icon>
          </div>
          <div v-if="tagVisible && problem.tags && problem.tags.length" class="mobile-problem-tags">
            <el-tag
              v-for="tag in problem.tags"
              :key="tag"
              size="small"
              type="info"
              :color="getTagColor(tag)"
              @click="queryTag(tag)"
            >
              <span class="mobile-tag-text">{{ tag }}</span>
            </el-tag>
          </div>
          <div class="mobile-problem-meta">
            <button
              type="button"
              class="mobile-level-pill"
              :style="{ background: levels[problem.level]?.color || '#909399' }"
              @click="filter.level = problem.level, applyFilters()"
            >
              {{ levels[problem.level]?.label || '未知难度' }}
            </button>
            <span>{{ problem.acCnt || 0 }} / {{ problem.submitCnt || 0 }} AC</span>
            <router-link class="rlink mobile-publisher" :to="'/user/' + problem.publisherUid">
              {{ problem.publisher }}
            </router-link>
          </div>
        </article>
      </div>

      <el-dialog v-model="importDialogVisible" title="导入题目预览" width="min(720px, 92vw)"
        :close-on-click-modal="!importLoading" :close-on-press-escape="!importLoading">
        <div v-loading="importLoading" class="import-preview" v-if="importPreview">
          <el-alert v-if="!importPreview.profileHealth?.ok" type="error" :closable="false"
            title="评测流程体检未通过，暂不能导入">
            <div v-for="item in importPreview.profileHealth?.errors || []" :key="item">{{ item }}</div>
          </el-alert>
          <el-descriptions :column="2" border class="import-summary">
            <el-descriptions-item label="标题" :span="2">{{ importPreview.title }}</el-descriptions-item>
            <el-descriptions-item label="时间限制">{{ importPreview.timeLimit }} ms</el-descriptions-item>
            <el-descriptions-item label="空间限制">{{ importPreview.memoryLimit }} MB</el-descriptions-item>
            <el-descriptions-item label="测试点">{{ importPreview.cases }} 个</el-descriptions-item>
            <el-descriptions-item label="样例">{{ importPreview.samples }} 组</el-descriptions-item>
            <el-descriptions-item label="评测流程">{{ importPreview.profile }}</el-descriptions-item>
            <el-descriptions-item label="资产">{{ importPreview.assets?.length || 0 }} 个</el-descriptions-item>
            <el-descriptions-item label="标签" :span="2">
              <el-tag v-for="tag in importPreview.tags" :key="tag" type="info" class="preview-tag">{{ tag }}</el-tag>
              <span v-if="!importPreview.tags?.length">无</span>
            </el-descriptions-item>
          </el-descriptions>
          <div class="import-file-title">包内文件（{{ importPreview.fileCount }} 个）</div>
          <el-table :data="importPreview.files" size="small" max-height="240" empty-text="无数据或资产文件">
            <el-table-column prop="name" label="文件" show-overflow-tooltip />
            <el-table-column label="大小" width="110">
              <template #default="scope">{{ formatFileSize(scope.row.size) }}</template>
            </el-table-column>
          </el-table>
          <div v-if="importPreview.fileCount > importPreview.files.length" class="file-list-tip">
            仅显示前 {{ importPreview.files.length }} 个文件
          </div>
          <el-alert class="private-tip" type="info" :closable="false" title="导入后题目默认为私有题，仅你和授权协作者可见。" />
        </div>
        <template #footer>
          <el-button @click="importDialogVisible = false" :disabled="importLoading">取消</el-button>
          <el-button type="primary" @click="confirmProblemImport" :loading="importLoading"
            :disabled="!importToken || !importPreview?.profileHealth?.ok">
            确认导入
          </el-button>
        </template>
      </el-dialog>
  </div>
</template>

<script>
import axios from "axios"
import qs from 'qs'

export default {
  name: 'problemList',
  data() {
    return {
      problemList: [],
      total: 0,
      pid: '',
      currentPage: 1,
      finished: false,
      filter: {
        name: null,
        level: null,
        tags: [],
        publisherUid: null
      },
      levels: [
        {
          index: 0,
          label: '暂未评级',
          color: '#BFBFBF'
        },
        {
          index: 1,
          label: '入门',
          color: '#FE4C61'
        },
        {
          index: 2,
          label: '普及',
          color: '#FFC116'
        },
        {
          index: 3,
          label: '提高',
          color: '#52C41A'
        },
        {
          index: 4,
          label: '省选',
          color: '#3498DB'
        },
        {
          index: 5,
          label: 'NOI / NOI+',
          color: '#0E1D69'
        },
        {
          index: 6,
          label: '不限难度',
        },
      ],
      tagColorList: [
        '#2d8cf0',
        '#3f51b5',
        '#9c27b0',
        '#009688',
        '#19be6b',
        '#689f38',
        '#ff9900',
        '#E91E63',
        '#ed4014'
      ],
      tagList: [],
      tagColorMap: {},
      tagVisible: true,
      publisherList: [],
      importDialogVisible: false,
      importLoading: false,
      importPreview: null,
      importToken: ''
    }
  },
  methods: {
    openProblem() {
      const pid = Number(this.pid);
      if (!Number.isSafeInteger(pid) || pid <= 0) {
        this.$message.warning('请输入有效的题号');
        return;
      }
      this.$router.push('/problem/' + pid);
    },
    applyFilters() {
      this.currentPage = 1;
      this.all();
    },
    all() {
      this.finished = false;
      let param = {}, url = location.pathname;
      if (this.filter.name) param.name = this.filter.name;
      if (this.filter.level !== null) param.level = this.filter.level;
      if (this.filter.publisherUid) param.publisherUid = this.filter.publisherUid;
      if (this.filter.tags?.length) param.tags = JSON.stringify(this.filter.tags);
      if (this.currentPage > 1)
        param.pageId = this.currentPage;
      let nurl = qs.stringify(param);
      if (nurl) url += ('?' + nurl);
      history.state.current = url;
      history.replaceState(history.state, null, url);
      axios.post('/api/problem/getProblemList', {
        pageId: this.currentPage,
        filter: this.filter
      }).then(res => {
        this.problemList = res.data.data;
        this.total = res.data.total;
        this.finished = true;
      }).catch(err => {
        this.$message.error('获取题目列表失败' + err.message);
      }).finally(() => {
        this.finished = true;
      });
    },
    handleCurrentChange(val) {
      this.currentPage = val;
      this.all();
    },
    addProblem() {
      axios.post('/api/problem/createProblem').then(res => {
        if (res.status === 200) {
          this.$router.push('/problem/edit/' + res.data.pid);
        } else {
          this.$message.error('添加题目失败' + res.data.message);
        }
      });
    },
    selectProblemPackage() {
      this.$refs.problemPackageInput?.click();
    },
    async previewProblemPackage(event) {
      const input = event && event.target;
      const file = input && input.files && input.files[0];
      if (!file) return;
      this.importLoading = true;
      this.importPreview = null;
      this.importToken = '';
      try {
        const form = new FormData();
        form.append('file', file);
        const res = await axios.post('/api/problem/previewProblemImport', form, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        if (res.status !== 200 || !res.data?.token || !res.data?.preview) {
          throw new Error(res.data?.message || '无法解析题目包');
        }
        this.importToken = res.data.token;
        this.importPreview = res.data.preview;
        this.importDialogVisible = true;
      } catch (err) {
        this.$message.error(err.message || '题目包预览失败');
      } finally {
        this.importLoading = false;
        if (input) input.value = '';
      }
    },
    async confirmProblemImport() {
      if (!this.importToken) return;
      this.importLoading = true;
      try {
        const res = await axios.post('/api/problem/importProblem', { token: this.importToken });
        if (res.status !== 200 || !res.data?.pid) {
          throw new Error(res.data?.message || '导入题目失败');
        }
        const pid = res.data.pid;
        this.importDialogVisible = false;
        this.$message.success(`题目 #${pid} 导入成功`);
        this.$router.push(`/problem/edit/${pid}`);
      } catch (err) {
        this.$message.error(err.message || '导入题目失败');
      } finally {
        this.importLoading = false;
      }
    },
    formatFileSize(bytes) {
      const value = Number(bytes || 0);
      if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(2)} MB`;
      if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
      return `${value} B`;
    },
    cellStyle({ columnIndex }) {
      return { textAlign: columnIndex === 1 ? 'left' : 'center' };
    },
    acRate(row) {
      const submit = Number(row.submitCnt || 0);
      if (!submit) return 0;
      return Math.round((Number(row.acCnt || 0) / submit) * 100);
    },
    acRateColor(row) {
      const rate = this.acRate(row);
      if (rate >= 70) return '#52C41A';
      if (rate >= 40) return '#FFC116';
      return '#FE4C61';
    },
    clear() {
      this.pid = '';
      this.filter = {
        name: null,
        level: null,
        tags: [],
        publisherUid: null
      };
      this.applyFilters();
    },
    hash(str) {
      let t = 0;
      for (let i = 0; i < str.length; i++)
        t = 31 * t + str.charCodeAt(i);
      return t;
    },
    getTagColor(tag) {
      return this.tagColorMap[tag] || this.tagColorList[this.hash(tag) % this.tagColorList.length];
    },
    queryTag(tag) {
      let list = this.filter.tags;
      const index = list.indexOf(tag);
      if (index !== -1) {
        list.splice(index, 1);
      } else {
        list.push(tag);
      }
      this.applyFilters();
    },
    switchTag() {
      this.tagVisible = !this.tagVisible;
      localStorage.setItem('tagVisible', this.tagVisible);
    }
  },
  mounted() {
    if (localStorage.getItem('tagVisible') !== null)
      this.tagVisible = localStorage.getItem('tagVisible') === 'true';
    let query = this.$route.query;
    if (query.name) this.filter.name = query.name;
    if (query.level) this.filter.level = parseInt(query.level);
    if (query.tags) this.filter.tags = JSON.parse(query.tags);
    if (query.publisherUid) this.filter.publisherUid = parseInt(query.publisherUid);
    if (query.pageId) this.currentPage = parseInt(query.pageId);
    const tagIds = String(query.tagIds || '')
      .split(',')
      .map((item) => Number(item))
      .filter((item) => Number.isSafeInteger(item) && item > 0);
    axios.post('/api/problem/getProblemTags', { detail: true }).then(res => {
      if (res.status === 200) {
        const tags = res.data.tags || [];
        this.tagColorMap = {};
        for (const item of tags) {
          if (item.color) this.tagColorMap[item.name] = item.color;
        }
        this.tagList = tags.map((item) => item.name);
        this.tagList = this.tagList.sort((a, b) => {
          const ac = this.getTagColor(a);
          const bc = this.getTagColor(b);
          return ac === bc ? a.localeCompare(b, 'zh-CN') : ac.localeCompare(bc);
        });
        if (tagIds.length) {
          const wanted = new Set(tagIds);
          this.filter.tags = tags.filter((item) => wanted.has(Number(item.id))).map((item) => item.name);
          this.all();
        }
      } else {
        this.$message.error('获取题目标签失败' + res.data.message);
      }
    });
    axios.post('/api/problem/getProblemPublishers').then(res => {
      if (res.status === 200) {
        this.publisherList = res.data;
      } else {
        this.$message.error('获取出题人失败' + res.data.message);
      }
    });
    if (!tagIds.length) this.all();
  }
}
</script>

<!-- Add "scoped" attribute to limit CSS to this component only -->
<style scoped>
.problem-page {
  text-align: center;
  margin: 0 auto;
  max-width: 1300px;
}

.package-file-input {
  display: none;
}

.import-preview {
  text-align: left;
}

.import-summary {
  margin-top: 12px;
}

.preview-tag {
  margin: 2px 6px 2px 0;
  cursor: default;
}

.import-file-title {
  margin: 16px 0 8px;
  font-weight: 600;
  color: #303133;
}

.file-list-tip {
  margin-top: 6px;
  color: #909399;
  font-size: 12px;
}

.private-tip {
  margin-top: 14px;
}

.filter-row {
  display: inline-flex;
  align-items: flex-start;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
  max-width: 100%;
  margin-bottom: 14px;
}

.sub-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding-bottom: 14px;
  margin-bottom: 14px;
  border-bottom: 1px solid #ebeef5;
}

.sub-title {
  font-weight: bolder;
  color: #3f3f3f;
  white-space: nowrap;
}

.title-container {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.title-left {
  display: flex;
  align-items: center;
}

.tags-right {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
}

.el-tag {
  cursor: pointer;
  margin-left: 5px;
}

.tag-text {
  color: white;
  font-weight: 600;
  font-size: 14px;
}

.ac-cell {
  display: flex;
  flex-direction: column;
  gap: 5px;
  align-items: center;
  padding: 0 8px;
}

.ac-count {
  font-size: 13px;
  color: #606266;
}

.ac-cell :deep(.el-progress) {
  width: 100%;
}

.ac-cell :deep(.el-progress-bar__outer) {
  background-color: #f0f2f5;
}

.el-form--inline .el-form-item {
  margin-right: 15px;
}

.mobile-problem-list {
  display: none;
}

@media (max-width: 768px) {
  .problem-page {
    width: 100%;
  }

  .sub-header {
    flex-wrap: wrap;
    justify-content: center;
  }

  .sub-header :deep(.el-pagination) {
    width: 100%;
    justify-content: center;
    flex-wrap: wrap;
  }

  .filter-row {
    display: grid;
    grid-template-columns: 1fr;
    width: 100%;
  }

  .filter-row :deep(.el-form) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    width: 100%;
  }

  .filter-row :deep(.el-form-item) {
    min-width: 0;
    margin: 0;
  }

  .filter-row :deep(.el-input),
  .filter-row :deep(.el-select) {
    width: 100% !important;
  }

  .filter-actions {
    justify-content: center;
  }

  .filter-actions :deep(.el-button) {
    min-height: 32px;
    padding: 6px 12px;
  }

  .filter-row :deep(.el-form--inline) {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  }

  .filter-row :deep(.el-form-item:nth-child(5)) {
    grid-column: 1 / -1;
  }

  .desktop-problem-table {
    display: none;
  }

  .mobile-problem-list {
    display: grid;
    gap: 8px;
    text-align: left;
  }

  .mobile-problem-card {
    min-width: 0;
    padding: 12px;
    background: #fff;
    border: 1px solid #e8ebf0;
    border-radius: 10px;
    box-shadow: 0 2px 8px rgba(31, 45, 61, 0.04);
  }

  .mobile-problem-head {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 8px;
    align-items: start;
  }

  .mobile-problem-id {
    padding-top: 2px;
    color: #909399;
    font-size: 12px;
  }

  .mobile-problem-title {
    color: #303133;
    font-size: 15px;
    font-weight: 650;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .mobile-private-icon {
    margin-top: 3px;
    color: #909399;
  }

  .mobile-problem-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin: 8px 0 0 28px;
  }

  .mobile-problem-tags .el-tag {
    height: 22px;
    margin: 0;
    border: 0;
  }

  .mobile-tag-text {
    color: #fff;
    font-size: 12px;
    font-weight: 600;
  }

  .mobile-problem-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    align-items: center;
    margin: 10px 0 0 28px;
    color: #7b8494;
    font-size: 12px;
  }

  .mobile-level-pill {
    min-height: 24px;
    padding: 3px 9px;
    color: #fff;
    font: inherit;
    font-weight: 600;
    border: 0;
    border-radius: 999px;
  }

  .mobile-publisher {
    margin-left: auto;
    font-size: 12px;
  }

  .title-container {
    align-items: flex-start;
    gap: 6px;
  }

  .title-left {
    min-width: 0;
  }

  .tags-right {
    justify-content: flex-start;
  }
}

@media (max-width: 360px) {
  .filter-row :deep(.el-form),
  .filter-row :deep(.el-form--inline) {
    grid-template-columns: 1fr;
  }

  .filter-row :deep(.el-form-item:nth-child(5)) {
    grid-column: auto;
  }
}
</style>
