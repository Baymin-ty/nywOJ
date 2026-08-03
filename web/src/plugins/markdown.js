import { defineAsyncComponent, h } from 'vue';

const unwrap = (mod) => mod.default || mod;
const LoadingMarkdown = {
  render() {
    return h('div', { class: 'markdown-loading' });
  },
};

let hljsPromise;
let katexPromise;
let previewPromise;
let editorPromise;

const loadHljs = () => {
  if (!hljsPromise) {
    hljsPromise = Promise.all([
      import(/* webpackChunkName: "markdown-preview" */ 'highlight.js/lib/core'),
      import(/* webpackChunkName: "markdown-preview" */ 'highlight.js/lib/languages/cpp'),
    ]).then(([hljsMod, cppMod]) => {
      const hljs = unwrap(hljsMod);
      hljs.registerLanguage('cpp', unwrap(cppMod));
      return hljs;
    });
  }
  return hljsPromise;
};

const loadKatex = () => {
  if (!katexPromise) {
    katexPromise = Promise.all([
      import(/* webpackChunkName: "markdown-katex" */ '@kangc/v-md-editor/lib/plugins/katex/npm'),
      import(/* webpackChunkName: "markdown-katex" */ 'katex/dist/katex.min.css'),
    ]).then(([katexMod]) => unwrap(katexMod));
  }
  return katexPromise;
};

const extendXss = (component) => {
  component.xss.extend({
    whiteList: {
      svg: ['preserveaspectratio'],
    },
  });
};

// The copy-code plugin copies on click but gives no feedback. This companion
// plugin briefly swaps the button's copy icon for a green check-mark (~1s) so a
// successful copy is visible. It mirrors copy-code's own preview-plugin pattern
// (a mixin that delegates clicks on the preview element) so it applies to every
// <v-md-preview>/<v-md-editor> with no per-call wiring.
const COPIED_CHECK_HTML =
  '<i style="color:#52c41a"><svg viewBox="64 64 896 896" focusable="false" data-icon="check" '
  + 'width="1em" height="1em" fill="currentColor" aria-hidden="true"><path d="M912 190h-69.9c-9.8 '
  + '0-19.1 4.5-25.1 12.2L404.7 724.5 207 474a32 32 0 00-25.1-12.2H112c-6.7 0-10.4 7.7-6.3 12.9l273.9 '
  + '347c12.8 16.2 37.4 16.2 50.3 0l488.4-618.9c4.1-5.1.4-12.8-6.3-12.8z"></path></svg></i>';

const getMarkdownPreviewEl = (el) => {
  const cls = 'v-md-editor-preview';
  if (!el || !el.classList) return null;
  return el.classList.contains(cls) ? el : el.querySelector('.' + cls);
};

const findCopyCodeBtn = (el) => {
  let node = el;
  while (node && node.classList) {
    if (node.classList.contains('v-md-copy-code-btn')) return node;
    node = node.parentNode;
  }
  return null;
};

const createCopyFeedbackPlugin = () => ({
  install(VMd) {
    if (!VMd.mixins) VMd.mixins = [];
    VMd.mixins.push({
      mounted() {
        this.$nextTick(() => {
          const previewEl = getMarkdownPreviewEl(this.$el);
          if (previewEl) previewEl.addEventListener('click', this.handleCopyCodeFeedback);
        });
      },
      beforeUnmount() {
        const previewEl = getMarkdownPreviewEl(this.$el);
        if (previewEl) previewEl.removeEventListener('click', this.handleCopyCodeFeedback);
      },
      methods: {
        handleCopyCodeFeedback(e) {
          const btn = findCopyCodeBtn(e.target);
          if (!btn || btn.dataset.copied) return; // ignore while feedback is showing
          const original = btn.innerHTML;
          btn.dataset.copied = '1';
          btn.innerHTML = COPIED_CHECK_HTML;
          setTimeout(() => {
            btn.innerHTML = original;
            delete btn.dataset.copied;
          }, 1000);
        },
      },
    });
  },
});

// v-md-editor's KaTeX parser intentionally rejects whitespace next to `$`.
// That leaves common table cells such as `$ \\le 10 $` unrendered. Handle only
// the whitespace-padded form here and leave all other delimiter decisions to
// the upstream parser.
const whitespacePaddedMathInline = (state, silent) => {
  if (state.src[state.pos] !== '$') return false;

  const start = state.pos + 1;
  let match = start;

  while ((match = state.src.indexOf('$', match)) !== -1) {
    let pos = match - 1;
    while (state.src[pos] === '\\') pos -= 1;

    // An odd number of backslashes escapes the closing dollar sign.
    if ((match - pos) % 2 === 1) break;
    match += 1;
  }

  if (match === -1) return false;

  const rawContent = state.src.slice(start, match);
  const content = rawContent.replace(/^[ \t]+|[ \t]+$/g, '');
  const nextChar = state.src.charCodeAt(match + 1);

  if (!content || content === rawContent || (nextChar >= 0x30 && nextChar <= 0x39)) {
    return false;
  }

  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.markup = '$';
    token.content = content;
  }

  state.pos = match + 1;
  return true;
};

const createWhitespacePaddedMathPlugin = () => ({
  install(VMd) {
    VMd.vMdParser.extendMarkdown((markdownParser) => {
      markdownParser.inline.ruler.before(
        'math_inline',
        'math_inline_whitespace_padded',
        whitespacePaddedMathInline
      );
    });
  },
});

const loadPreview = () => {
  if (!previewPromise) {
    previewPromise = (async () => {
      const [
        previewMod,
        themeMod,
        copyCodeMod,
        katexPlugin,
        hljs,
      ] = await Promise.all([
        import(/* webpackChunkName: "markdown-preview" */ '@kangc/v-md-editor/lib/preview'),
        import(/* webpackChunkName: "markdown-preview" */ '@kangc/v-md-editor/lib/theme/github.js'),
        import(/* webpackChunkName: "markdown-preview" */ '@kangc/v-md-editor/lib/plugins/copy-code/index'),
        loadKatex(),
        loadHljs(),
        import(/* webpackChunkName: "markdown-preview" */ '@kangc/v-md-editor/lib/plugins/copy-code/copy-code.css'),
        import(/* webpackChunkName: "markdown-preview" */ '@kangc/v-md-editor/lib/theme/style/github.css'),
      ]);

      const VMdPreview = unwrap(previewMod);
      extendXss(VMdPreview);
      VMdPreview
        .use(unwrap(themeMod), { Hljs: hljs })
        .use(katexPlugin())
        .use(createWhitespacePaddedMathPlugin())
        .use(unwrap(copyCodeMod)())
        .use(createCopyFeedbackPlugin());
      return VMdPreview;
    })();
  }
  return previewPromise;
};

const loadEditor = () => {
  if (!editorPromise) {
    editorPromise = (async () => {
      const Codemirror = unwrap(await import(/* webpackChunkName: "markdown-editor" */ 'codemirror'));
      const [
        editorMod,
        themeMod,
        copyCodeMod,
        katexPlugin,
        hljs,
      ] = await Promise.all([
        import(/* webpackChunkName: "markdown-editor" */ '@kangc/v-md-editor/lib/codemirror-editor'),
        import(/* webpackChunkName: "markdown-editor" */ '@kangc/v-md-editor/lib/theme/github.js'),
        import(/* webpackChunkName: "markdown-editor" */ '@kangc/v-md-editor/lib/plugins/copy-code/index'),
        loadKatex(),
        loadHljs(),
        import(/* webpackChunkName: "markdown-editor" */ '@kangc/v-md-editor/lib/plugins/copy-code/copy-code.css'),
        import(/* webpackChunkName: "markdown-editor" */ '@kangc/v-md-editor/lib/style/codemirror-editor.css'),
        import(/* webpackChunkName: "markdown-editor" */ '@kangc/v-md-editor/lib/theme/style/github.css'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/lib/codemirror.css'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/mode/markdown/markdown'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/mode/javascript/javascript'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/mode/css/css'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/mode/htmlmixed/htmlmixed'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/mode/vue/vue'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/addon/edit/closebrackets'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/addon/edit/closetag'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/addon/edit/matchbrackets'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/addon/display/placeholder'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/addon/selection/active-line'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/addon/scroll/simplescrollbars'),
        import(/* webpackChunkName: "markdown-editor" */ 'codemirror/addon/scroll/simplescrollbars.css'),
      ]);

      const VMdEditor = unwrap(editorMod);
      VMdEditor.Codemirror = Codemirror;
      extendXss(VMdEditor);
      VMdEditor
        .use(unwrap(themeMod), { Hljs: hljs })
        .use(katexPlugin())
        .use(createWhitespacePaddedMathPlugin())
        .use(unwrap(copyCodeMod)())
        .use(createCopyFeedbackPlugin());
      return VMdEditor;
    })();
  }
  return editorPromise;
};

export const registerMarkdownComponents = (app) => {
  app.component('v-md-preview', defineAsyncComponent({
    loader: loadPreview,
    loadingComponent: LoadingMarkdown,
  }));
  app.component('v-md-editor', defineAsyncComponent({
    loader: loadEditor,
    loadingComponent: LoadingMarkdown,
  }));
};
