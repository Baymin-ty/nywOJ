<template>
  <a class="skip-link" href="#main-content">跳到主要内容</a>
  <el-container class="app-shell">
    <el-header>
      <myHeader />
    </el-header>
    <el-main id="main-content" tabindex="-1">
      <router-view :key="routerViewKey" />
    </el-main>
    <el-footer id="footer">
      <div style="font-weight: 600; color:#74767a">
        nywOJ powered by
        <a href="https://github.com/Baymin-ty/nywOJ" target="_blank" class="rainbow">nywOJ</a>
        Developed by
        <span style="color: black;">ty</span>
      </div>
      <div>
        <a href="https://beian.miit.gov.cn/" target="_blank" class="rainbow">苏ICP备2025197653号-1</a>
      </div>
    </el-footer>
  </el-container>
</template>

<script>
import myHeader from './components/myHeader.vue'
import axios from "axios";

export default {
  name: 'App',
  components: {
    myHeader,
  },
  computed: {
    routerViewKey() {
      if (/^\/problem\/case\/\d+$/.test(this.$route.path)) return this.$route.path;
      return this.$route.fullPath;
    }
  },
  mounted() {
    axios.post('/api/judge/getLangs').then(res => {
      if (res.status === 200) {
        this.$store.state.langList = res.data.data
      }
    }).catch(() => {
      this.$store.state.langList = {};
    });

  },
}
</script>

<style>
li,
#app {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Helvetica, Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  margin: 0 auto;
  color: #2c3e50;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

.app-shell {
  min-height: 100vh;
  min-height: 100dvh;
  min-width: 0;
}

.skip-link {
  position: fixed;
  top: max(8px, env(safe-area-inset-top));
  left: max(8px, env(safe-area-inset-left));
  z-index: 10000;
  padding: 9px 14px;
  color: #fff;
  text-decoration: none;
  background: var(--el-color-primary);
  border-radius: 6px;
  box-shadow: var(--el-box-shadow-light);
  transform: translateY(calc(-100% - 20px));
  transition: transform 0.15s ease;
}

.skip-link:focus {
  transform: translateY(0);
}

.el-table .success {
  --el-table-tr-bg-color: var(--el-color-success-light-9);
}

.el-table .warning {
  --el-table-tr-bg-color: var(--el-color-warning-light-9);
}

.el-header {
  padding: 0;
  position: sticky;
  top: 0;
  z-index: 20;
}

.el-loading-mask {
  z-index: 10;
}

body {
  margin: 0;
  padding-right: 0 !important;
  background: #f6f7f9;
  overflow-y: overlay;
}

html,
body,
#app {
  min-width: 0;
  max-width: 100%;
}

html {
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
}

.el-main {
  min-width: 0;
}

.card-header,
.el-dialog__header,
.el-form-item__label {
  font-weight: bolder;
  color: #3f3f3f;
}

.rlink {
  text-decoration: none;
  font-weight: 500;
  cursor: pointer;
  color: #558CDD;
}

.rlink:hover {
  color: #2d71d7;
}

a:focus-visible,
button:focus-visible,
[role="button"]:focus-visible,
[tabindex]:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 2px;
}

blockquote {
  margin: 0;
}

#hidden {
  margin: 5px;
}

.el-card__header {
  padding: 15px 18px;
}

.rainbow {
  margin: 10px;
  text-decoration: none;
  background-image: linear-gradient(92deg, rgb(38, 243, 93) 0%, rgb(254, 171, 58) 100%);
  color: rgb(38, 82, 243);
  background-clip: text;
  -webkit-text-fill-color: transparent;
  font-weight: 600;
  animation: 10s linear 0s infinite normal none running hue;
}

@keyframes hue {
  from {
    -webkit-filter: hue-rotate(0deg);
  }

  to {
    -webkit-filter: hue-rotate(-360deg);
  }
}

#footer {
  text-align: center;
  margin-bottom: 8px;
  color: #909399;
  font-size: 12px;
  line-height: 1.5;
}

#footer>div {
  margin: 3px 5px;
}

#footer .rainbow {
  margin: 0 5px;
}

@media (max-width: 768px) {
  .hide-on-mobile {
    display: none !important;
  }
}

.el-message {
  margin-top: 50px;
}

@media (max-width: 900px) {
  .el-header {
    height: calc(56px + env(safe-area-inset-top));
  }
}

@media (max-width: 768px) {
  html,
  body,
  #app {
    width: 100%;
    overflow-x: hidden;
  }

  body {
    overflow-x: hidden;
    overflow-y: auto;
  }

  .el-main {
    padding: 10px max(10px, env(safe-area-inset-right)) 10px max(10px, env(safe-area-inset-left)) !important;
    background: #f6f7f9;
  }

  .el-main > * {
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
  }

  .el-card__header {
    padding: 12px;
  }

  .el-card__body {
    padding: 12px;
  }

  .card-header {
    height: auto !important;
    min-height: 28px;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .el-row {
    min-width: 0 !important;
  }

  .el-col {
    min-width: 0 !important;
    max-width: 100%;
  }

  /* 仅清零路由内容区里的行内 min-width（多为页面根容器的 min-width: 600/800px），
     避免移动端横向滚动。限定在 .el-main 内，不波及顶栏 / 底栏 / 弹窗等全局元素。 */
  .el-main [style*="min-width"] {
    min-width: 0 !important;
  }

  .el-form--inline {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
  }

  .el-form--inline .el-form-item {
    display: block;
    margin-right: 0 !important;
    margin-bottom: 0 !important;
  }

  .el-form--inline .el-form-item__content,
  .el-form--inline .el-input,
  .el-form--inline .el-select {
    width: 100% !important;
  }

  .el-form-item,
  .el-form-item__content,
  .el-input,
  .el-input-number,
  .el-select,
  .el-date-editor {
    min-width: 0;
    max-width: 100%;
  }

  .el-form-item__label {
    height: auto;
    line-height: 1.35;
    white-space: normal;
  }

  .el-input__inner,
  .el-select__input,
  .el-textarea__inner {
    font-size: 16px;
  }

  .el-button-group {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .el-button-group > .el-button {
    border-radius: 4px !important;
    margin-left: 0 !important;
  }

  .el-pagination {
    max-width: 100%;
    white-space: normal;
    justify-content: center;
  }

  .el-pagination .el-pagination__sizes,
  .el-pagination .el-pagination__jump {
    margin-left: 4px;
  }

  .el-table {
    width: 100% !important;
    min-width: 0;
    max-width: 100%;
    font-size: 12px;
  }

  /* Tables without a dedicated card view fill the available width first and
     only scroll when their real column widths exceed it.  Do not impose one
     global pixel width here: short two/three-column tables should shrink with
     the phone, while dense tables can still use Element Plus' own scroller. */
  .el-table__inner-wrapper,
  .el-table__body-wrapper,
  .el-table__header-wrapper,
  .el-table__footer-wrapper {
    max-width: 100%;
  }

  .el-table__body-wrapper .el-scrollbar__wrap {
    overflow-x: auto !important;
    overscroll-behavior-x: contain;
    -webkit-overflow-scrolling: touch;
    touch-action: pan-x pan-y;
  }

  .el-table__header,
  .el-table__body,
  .el-table__footer {
    min-width: 100% !important;
  }

  /* Opt-in for genuinely dense/editable tables.  Their minimum is local to
     the table scroller, so the page itself never becomes wider. */
  .mobile-scroll-table .el-table__header,
  .mobile-scroll-table .el-table__body,
  .mobile-scroll-table .el-table__footer {
    min-width: var(--mobile-table-min-width, 560px) !important;
  }

  /* Sticky/fixed columns can cover most of a narrow table. On phones the
     complete row scrolls as one surface instead. */
  .el-table-fixed-column--left,
  .el-table-fixed-column--right {
    position: static !important;
    right: auto !important;
    left: auto !important;
  }

  button,
  a,
  .el-button,
  .el-menu-item,
  .el-dropdown-menu__item {
    touch-action: manipulation;
  }

  .el-dialog {
    width: calc(100vw - 20px - env(safe-area-inset-left) - env(safe-area-inset-right)) !important;
    max-height: calc(100vh - 20px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
    max-height: calc(100dvh - 20px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
    margin: max(10px, env(safe-area-inset-top)) auto max(10px, env(safe-area-inset-bottom)) !important;
    display: flex;
    flex-direction: column;
  }

  .el-drawer {
    max-width: calc(100vw - env(safe-area-inset-left) - env(safe-area-inset-right));
  }

  .el-dialog__body {
    min-height: 0;
    max-height: 70vh;
    max-height: 70dvh;
    padding: 14px;
    overflow-y: auto;
  }

  .el-dialog__footer {
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 14px 14px;
  }

  .el-dialog__footer .el-button {
    margin-left: 0;
  }

  .el-message-box {
    width: calc(100vw - 20px) !important;
    max-width: 420px;
  }

  .el-message,
  .el-notification {
    width: calc(100vw - 20px) !important;
    min-width: 0 !important;
    max-width: 420px;
    box-sizing: border-box;
  }

  .el-notification {
    right: 10px !important;
  }

  .el-popper,
  .el-dropdown__popper,
  .el-select__popper,
  .el-picker__popper,
  .el-cascader__dropdown {
    max-width: calc(100vw - 16px) !important;
    box-sizing: border-box;
  }

  .el-select-dropdown__wrap,
  .el-cascader-panel {
    max-height: min(60vh, 480px);
    max-height: min(60dvh, 480px);
  }

  .el-dropdown__popper .el-scrollbar__wrap {
    max-height: min(60vh, 480px);
    max-height: min(60dvh, 480px);
    overscroll-behavior: contain;
  }

  .el-dropdown-menu__item {
    min-height: 36px;
  }

  .el-select-dropdown,
  .el-select-dropdown__item,
  .el-cascader-node,
  .el-picker-panel {
    max-width: calc(100vw - 20px) !important;
  }

  .el-cascader-panel {
    overflow-x: auto;
    overscroll-behavior: contain;
  }

  .el-picker-panel__body-wrapper {
    max-width: 100%;
    overflow-x: auto;
  }

  pre,
  code,
  .v-md-editor-preview {
    max-width: 100%;
    box-sizing: border-box;
  }

  pre {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }

  .el-main .v-md-editor-preview table,
  .el-main .markdown-body table {
    display: block;
    max-width: 100%;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }

  .el-descriptions__body,
  .el-scrollbar,
  .el-tabs,
  .el-collapse,
  .el-upload,
  .el-upload-dragger {
    min-width: 0;
    max-width: 100%;
  }

  .el-descriptions__body {
    overflow-x: auto;
  }

  /* Markdown 编辑器在窄屏改为上下分栏，避免编辑区和预览区各自只剩半屏宽度。 */
  .el-main .v-md-editor {
    height: 760px !important;
    min-width: 0;
  }

  .el-main .v-md-editor__toolbar {
    overflow-x: auto;
    overscroll-behavior-x: contain;
  }

  .el-main .v-md-editor__main {
    display: grid !important;
    grid-template-columns: minmax(0, 1fr) !important;
    grid-template-rows: repeat(2, minmax(280px, 1fr));
  }

  .el-main .v-md-editor__editor-wrapper,
  .el-main .v-md-editor__preview-wrapper {
    width: 100% !important;
    min-width: 0 !important;
    height: auto !important;
  }

  .el-main .v-md-editor__preview-wrapper {
    border-top: 1px solid var(--el-border-color-lighter);
  }

  .el-main .v-md-editor__editor-wrapper:only-child,
  .el-main .v-md-editor__preview-wrapper:only-child {
    grid-row: 1 / -1;
  }

  img,
  video,
  iframe,
  .v-md-editor-preview img {
    max-width: 100%;
  }

  img,
  video {
    height: auto;
  }

  #footer {
    height: auto;
    font-size: 12px;
    padding: 0 8px max(8px, env(safe-area-inset-bottom));
  }
}

@media (max-width: 768px) and (hover: none) and (pointer: coarse) {
  .el-button:not(.is-link),
  .el-input__wrapper,
  .el-select__wrapper,
  .el-input-number,
  .el-date-editor,
  .el-dropdown-menu__item,
  .el-pagination button,
  .el-pager li {
    min-height: 44px;
  }

  .el-pagination button,
  .el-pager li {
    min-width: 44px;
  }
}

/* Element Plus keeps a seven-page pager even when the available content area
   cannot contain it.  On phones retain the essential,
   keyboard-accessible previous/current/next controls instead of centering a
   wider strip partly outside the viewport. */
@media (max-width: 480px) {
  .el-pagination {
    width: 100%;
    padding: 0 !important;
    gap: 4px;
    overflow: hidden;
  }

  .el-pagination .el-pagination__total,
  .el-pagination .el-pagination__sizes,
  .el-pagination .el-pagination__jump,
  .el-pager li:not(.is-active) {
    display: none !important;
  }

  .el-pagination .el-pager {
    width: auto !important;
    min-width: 0 !important;
    flex: 0 0 auto;
  }

  .el-pagination .btn-prev,
  .el-pagination .btn-next,
  .el-pagination .el-pager li.is-active {
    margin: 0 !important;
  }
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    scroll-behavior: auto !important;
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
</style>
