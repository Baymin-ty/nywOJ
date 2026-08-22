// Unified judge pipeline — profile storage, presets & validation (M1).
//
// A problem's judging behaviour is described by a declarative `judgeProfile`
// (JSON) stored in problem.judgeProfile. See docs/judge-pipeline.md for the
// full schema. This module owns:
//   - buildPreset(id)        : starter profiles for the six problem types
//   - validateProfile(p)     : structural + safety validation (manage-gated)
//   - asset management       : data/{pid}/assets/<name> (+ top-level checker.cpp)
//   - HTTP handlers          : get/save profile, list/get/save/delete asset
//
// Profiles can be authored, validated, stored and served. If judgeProfile is
// NULL, the worker derives an equivalent preset from problem.type at runtime.

const fs = require('fs');
const path = require('path');
const db = require('../../db');
const { handler, fail, ok } = require('../../db/util');
const { getFile, setFile } = require('../../file');
const storage = require('../../storage');
const { recordEvent } = require('../../static');
const { problemAuth } = require('./core');
const { LANGUAGE_ROWS, GCC_GUARD, languageBit, languageRows, ensureLanguageIds } = require('../judge/languages');
const {
  PRIMARY_INPUT, ANY_LANG, isLangMap,
  primarySourceName, slotDisplayName, resolveCompileStep,
  profileLanguageNames, restrictsLanguages,
} = require('../judge/compilePlan');

const PROFILE_VERSION = 1;

const LANG_NAMES = LANGUAGE_ROWS.map((row) => row.name);

// ---- limits / allowlists ----
const MAX_SUBMIT_FILES = 6;
const MAX_COMPILE_STEPS = 8;
const MAX_RUN_STEPS = 12;
const MAX_ASSET_BYTES = 1024 * 1024;        // 1MB per asset
const MAX_PROFILE_BYTES = 256 * 1024;       // 256KB serialized profile
const HARD_TIME_MS = 10000;
const HARD_MEM_MB = 512;

// argv[0] basenames the setter may invoke as a compile command. `auto` (the
// language default) bypasses this. Mirrors what's installed in the sandbox.
// g++-9 / gcc-9 是历史名字：沙箱镜像里它们只是指向 g++ / gcc(GCC 12) 的兼容软链。
// 新配置一律用 g++ / gcc，但白名单必须继续放行带版本号的写法——数据库里存量
// judgeProfile 的命令还是 /usr/bin/g++-9，去掉就会让老题保存不了。
const COMPILER_ALLOW = new Set(['g++-9', 'gcc-9', 'g++', 'gcc', 'python3', 'pylint']);

const NAME_RE = /^[A-Za-z0-9._-]{1,64}$/;   // asset / sandbox filenames
const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;     // submit keys / step ids / compile ids
const REF_STEP_RE = /^step:([A-Za-z0-9_-]+)\.(stdout|stderr)$/;

const badName = (s) => typeof s !== 'string' || !NAME_RE.test(s) || s.includes('..');
const badKey = (s) => typeof s !== 'string' || !KEY_RE.test(s);

const replaceAssetRef = (value, oldName, newName) => {
  if (typeof value === 'string') {
    if (value === oldName) return newName;
    if (value === `asset:${oldName}`) return `asset:${newName}`;
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => replaceAssetRef(item, oldName, newName));
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) value[key] = replaceAssetRef(value[key], oldName, newName);
  }
  return value;
};

const renameAssetInProfile = async (pid, oldName, newName) => {
  const row = await db.one('SELECT judgeProfile FROM problem WHERE pid=?', [pid]);
  if (!row || !row.judgeProfile) return;
  let profile;
  try {
    profile = JSON.parse(row.judgeProfile);
  } catch (_) {
    return;
  }
  const updated = replaceAssetRef(profile, oldName, newName);
  await db.query('UPDATE problem SET judgeProfile=? WHERE pid=?', [JSON.stringify(updated), pid]);
};

// ---- asset paths ----
// checker.cpp lives at the top-level path the worker reads;
// everything else under assets/. assetPath abstracts the difference.
const assetsDir = (pid) => path.join(__dirname, '..', '..', 'data', String(pid), 'assets');
const dataDir = (pid) => path.join(__dirname, '..', '..', 'data', String(pid));
const assetRel = (pid, name) =>
  name === 'checker.cpp' ? `./data/${pid}/checker.cpp` : `./data/${pid}/assets/${name}`;
const assetAbs = (pid, name) =>
  name === 'checker.cpp'
    ? path.join(dataDir(pid), 'checker.cpp')
    : path.join(assetsDir(pid), name);

// ============================================================================
// Presets — starter profiles. Model (per setter feedback):
//   · submit file = { name(filename, blank ⇒ named by chosen language), label,
//     kind, maxKB }. First source slot is the primary (mirrors submission.code/lang);
//     its name may also be a by-language map ({"C++":"solution.h", …}).
//   · compile step = { id(产物/可执行名), command:'auto'|argv|按语言映射,
//     inputs:[文件名…]，可选 artifacts/runArgs }。inputs 引用 submit 文件名、资产名或
//     `submit.main`（选手主代码，文件名随语言）。command:'auto' = 按选手语言编译主代码；
//     argv = 固定命令（grader/interactor，产物用 `-o {output}`）。
//   · run exec/check/pipeGroup 通过 exec=<compile id> 引用产物。
// ============================================================================
const sourceSlot = (name = '', label = '你的代码', maxKB = 100) => {
  const slot = { label, kind: 'source', maxKB };
  if (name) slot.name = name; // blank ⇒ 按所选语言默认命名；对象 ⇒ 按语言命名
  return slot;
};

// 编译选手主代码（按其语言），产物名 = id。
const autoCompile = (id = 'main') => ({ id, command: 'auto', inputs: [] });

// 固定 C++ 编译（与选手语言无关，如 checker/interactor/manager）：把 inputs 编译成 id。
// GCC_GUARD 限制诊断条数与模板展开深度，避免编译炸弹（另见 languages.js）。
const cppCompile = (id, inputs, extraArgs = []) => ({
  id, command: ['g++', '-O2', '-std=c++14', '-DONLINE_JUDGE', ...GCC_GUARD, ...extraArgs], inputs,
});

// 需要和选手代码一起编译的固定命令：只对 C++ 选手可用，别的语言由出题人在设计器里
// 补 `command["Python3"]` 等分支后才会开放提交。
const cppWithSubmission = (id, inputs, extraArgs = []) => ({
  id,
  command: { 'C++': ['g++', '-O2', '-std=c++14', '-DONLINE_JUDGE', ...GCC_GUARD, ...extraArgs] },
  inputs: { 'C++': inputs },
});

const execStep = (id, exec) => ({
  id, kind: 'exec', exec, args: [],
  stdin: { from: 'case.input' },
  limits: { time: 'problem', mem: 'problem' }, capture: ['stdout', 'stderr'],
});

const checkStep = (checker, runId = 'run') => ({
  id: 'check', kind: 'check', checker,
  args: ['case.input', `step:${runId}.stdout`, 'case.answer'],
});

const PRESETS = {
  traditional: () => ({
    version: PROFILE_VERSION, preset: 'traditional',
    submit: { mode: 'code', files: [sourceSlot()] },
    assets: [],
    compile: [autoCompile('main')],
    run: { perCase: [execStep('run', 'main'), checkStep('default')] },
  }),

  spj: () => ({
    version: PROFILE_VERSION, preset: 'spj',
    submit: { mode: 'code', files: [sourceSlot()] },
    assets: [{ name: 'checker.cpp', role: 'checker', lang: 'C++' }],
    compile: [autoCompile('main')],
    run: { perCase: [execStep('run', 'main'), checkStep('asset:checker.cpp')] },
  }),

  answer: () => ({
    version: PROFILE_VERSION, preset: 'answer',
    submit: { mode: 'answer', files: [] },
    assets: [],
    compile: [],
    run: { perCase: [{ id: 'check', kind: 'check', checker: 'default',
      args: ['case.input', 'submit.answer', 'case.answer'] }] },
  }),

  'answer-spj': () => ({
    version: PROFILE_VERSION, preset: 'answer-spj',
    submit: { mode: 'answer', files: [] },
    assets: [{ name: 'checker.cpp', role: 'checker', lang: 'C++' }],
    compile: [],
    run: { perCase: [{ id: 'check', kind: 'check', checker: 'asset:checker.cpp',
      args: ['case.input', 'submit.answer', 'case.answer'] }] },
  }),

  function: () => ({
    version: PROFILE_VERSION, preset: 'function',
    // 选手文件按语言命名（grader 用 #include "solution.h" / import solution 找它），
    // 编译命令也按语言分支：起始只给 C++，加语言时在设计器里补一条分支即可。
    submit: { mode: 'code', files: [sourceSlot({ 'C++': 'solution.h' }, '你的实现')] },
    assets: [
      { name: 'grader.cpp', role: 'grader', lang: 'C++' },
      { name: 'problem.h', role: 'header' },
    ],
    compile: [cppWithSubmission('prog',
      ['grader.cpp', 'problem.h', PRIMARY_INPUT],
      ['grader.cpp', '-o', '{output}'])],
    run: { perCase: [execStep('run', 'prog'), checkStep('default')] },
  }),

  interactive: () => ({
    version: PROFILE_VERSION, preset: 'interactive',
    submit: { mode: 'code', files: [sourceSlot()] },
    assets: [{ name: 'interactor.cpp', role: 'interactor', lang: 'C++' }],
    compile: [
      autoCompile('main'),
      cppCompile('interactor', ['interactor.cpp'], ['interactor.cpp', '-o', 'interactor']),
    ],
    run: { perCase: [{
      id: 'g', kind: 'pipeGroup',
      members: [
        { id: 'user', exec: 'main', args: [], limits: { time: 'problem', mem: 'problem' } },
        // testlib interactor argv = <input> <tout-scratch> <answer>; contestant I/O is via
        // the pipes. tout.txt is a throwaway file testlib opens for write; the answer is
        // passed at argv[3] so answer-aware interactors can validate against it (harmless
        // when unused — testlib just opens it read-only).
        { id: 'judge', exec: 'interactor', args: ['case.input', { literal: 'tout.txt' }, 'case.answer'], limits: { time: 10000, mem: 512 } },
      ],
      pipes: [
        { from: 'user.stdout', to: 'judge.stdin' },
        { from: 'judge.stdout', to: 'user.stdin' },
      ],
      verdictFrom: 'judge', chargeTimeTo: 'user',
    }] },
  }),

  communication: () => ({
    version: PROFILE_VERSION, preset: 'communication',
    submit: { mode: 'code', files: [sourceSlot({ 'C++': 'sol.cpp' })] },
    assets: [{ name: 'manager.cpp', role: 'manager', lang: 'C++' }],
    compile: [
      cppWithSubmission('solA', [PRIMARY_INPUT], ['-DSIDE_A', '{source}', '-o', '{output}']),
      cppWithSubmission('solB', [PRIMARY_INPUT], ['-DSIDE_B', '{source}', '-o', '{output}']),
      cppCompile('manager', ['manager.cpp'], ['manager.cpp', '-o', 'manager']),
    ],
    run: { perCase: [{
      id: 'g', kind: 'pipeGroup',
      members: [
        // manager talks to each side on a dedicated fd pair (a single fd can only
        // be one end of one pipe — both sides cannot share mgr.stdin). Convention:
        //   side A: fd3 = read from A, fd4 = write to A
        //   side B: fd5 = read from B, fd6 = write to B
        // argv = <input> <answer>; the contestant solutions use plain stdin/stdout.
        { id: 'mgr', exec: 'manager', args: ['case.input', 'case.answer'], limits: { time: 10000, mem: 512 } },
        { id: 'sideA', exec: 'solA', args: [], limits: { time: 'problem', mem: 'problem' } },
        { id: 'sideB', exec: 'solB', args: [], limits: { time: 'problem', mem: 'problem' } },
      ],
      pipes: [
        { from: 'sideA.stdout', to: 'mgr.3' },   // A → manager (fd3)
        { from: 'mgr.4', to: 'sideA.stdin' },    // manager (fd4) → A
        { from: 'sideB.stdout', to: 'mgr.5' },   // B → manager (fd5)
        { from: 'mgr.6', to: 'sideB.stdin' },    // manager (fd6) → B
      ],
      verdictFrom: 'mgr', chargeTimeTo: ['sideA', 'sideB'],
    }] },
  }),
};

const buildPreset = (id) => (PRESETS[id] || PRESETS.traditional)();
exports.buildPreset = buildPreset;

// `problem.type` value that best mirrors a profile for list display and import
// interoperability. Runtime behaviour is driven by the profile.
const presetToType = (profile) => {
  const p = profile && profile.preset;
  const steps = (profile && profile.run && profile.run.perCase) || [];
  const hasCustomCheck = steps.some((s) => s && s.kind === 'check' && s.checker !== 'default');
  // Answer-mode problems follow their actual check step, not the preset label:
  // an "answer" preset whose checker was switched to asset:<name> must land on
  // type 3 so list display agrees with the profile engine.
  if ((profile && profile.submit && profile.submit.mode === 'answer') || p === 'answer' || p === 'answer-spj') {
    return hasCustomCheck ? 3 : 2;
  }
  if (p === 'traditional') return 0;
  // spj / function / interactive / communication → checker-bearing code problems
  return p === undefined ? 0 : 1;
};
exports.presetToType = presetToType;

const typeToPresetId = (type) =>
  ({ 0: 'traditional', 1: 'spj', 2: 'answer', 3: 'answer-spj' }[Number(type)] || 'traditional');
exports.typeToPresetId = typeToPresetId;

// The canonical profile an existing `type` maps to. The worker uses this for
// rows that do not yet store judgeProfile.
const profileForType = (type) => buildPreset(typeToPresetId(type));
exports.profileForType = profileForType;

// M5 profile 体检: is this problem safe to judge under the profile engine?
// `existingAssets` = names present on disk (from listAssetsOf). Pure so scripts
// and the endpoint share it. Returns blocking errors + non-blocking warnings.
const profileHealth = (profile, existingAssets = [], langMask = null) => {
  const errors = [];
  const warnings = [];
  if (!profile || typeof profile !== 'object') {
    return { ok: false, errors: ['profile 为空或非对象'], warnings };
  }
  const v = validateProfile(profile, { existingAssets });
  if (!v.ok) errors.push(...v.errors);

  // 语言覆盖：编译步骤按语言分支时，题目「允许语言」里没被覆盖的语言提交会被拒绝。
  const supported = profileLanguageNames(profile);
  const isCode = ((profile.submit && profile.submit.mode) || 'code') === 'code';
  if (isCode && !supported.length) errors.push('没有任何语言可用于本题（检查编译步骤的语言分支）');
  if (isCode && supported.length && langMask != null) {
    const enabled = LANGUAGE_ROWS.filter((row) => languageBit(row.name) & langMask);
    const blocked = enabled.filter((row) => !supported.includes(row.name)).map((row) => row.name);
    if (blocked.length) {
      warnings.push(`题目允许的语言 ${blocked.join('、')} 未配置编译命令，选手选它们会被拒绝提交（当前支持: ${supported.join('、')}）`);
    }
  }

  // every author-declared asset must exist on disk, else compile/run breaks.
  const have = new Set(existingAssets);
  for (const a of (Array.isArray(profile.assets) ? profile.assets : [])) {
    if (a && a.name && !have.has(a.name)) errors.push(`缺少资产文件 ${a.name}（${a.role || 'asset'}）`);
  }
  // any `asset:<name>` checker reference must resolve too.
  for (const s of ((profile.run && profile.run.perCase) || [])) {
    if (s && s.kind === 'check' && typeof s.checker === 'string' && s.checker.startsWith('asset:')) {
      const name = s.checker.slice(6);
      if (!have.has(name)) errors.push(`check 步骤引用的资产 ${name} 不存在`);
    }
  }
  return { ok: errors.length === 0, errors, warnings, languages: supported };
};
exports.profileHealth = profileHealth;

// Contestant-facing judging summary: what to submit + how it's judged. Derived
// from judgeProfile when present, else from `type`. Safe to expose to
// anyone with problem view (no checker source, no internal step detail).
const PRESET_LABEL = {
  traditional: '传统题', spj: 'SPJ 自定义校验', answer: '提交答案题', 'answer-spj': '提交答案题 (SPJ)',
  function: '提交函数题', interactive: '交互题', communication: '通信题', custom: '自定义评测',
};
const summarizeJudge = (type, profileJson) => {
  let profile = null;
  if (profileJson) { try { profile = JSON.parse(profileJson); } catch (_) { profile = null; } }
  if (profile && typeof profile === 'object') {
    const preset = profile.preset || 'custom';
    const mode = (profile.submit && profile.submit.mode) || 'code';
    const steps = (profile.run && profile.run.perCase) || [];
    const hasPipe = steps.some((s) => s.kind === 'pipeGroup');
    const hasSpj = steps.some((s) => s.kind === 'check' && typeof s.checker === 'string' && s.checker.startsWith('asset:'));
    const submit = ((profile.submit && profile.submit.files) || []).map((f) => ({
      label: f.label || slotDisplayName(f.name) || '文件', kind: f.kind, name: slotDisplayName(f.name) || null,
    }));
    let compare;
    if (hasPipe) compare = '实时交互评测';
    else if (hasSpj) compare = '自定义校验 (Special Judge)';
    else if (mode === 'answer') compare = '答案文件对比';
    else compare = '文本逐字符对比';
    // 编译步骤按语言分支时，告诉选手本题只收哪些语言
    const languages = (mode === 'code' && restrictsLanguages(profile)) ? profileLanguageNames(profile) : null;
    return { kind: preset, label: PRESET_LABEL[preset] || '自定义评测', mode, compare, submit, languages };
  }
  const kind = typeToPresetId(type);
  const compare = { 0: '文本逐字符对比', 1: '自定义校验 (Special Judge)', 2: '答案文件对比', 3: '答案文件对比 + 自定义校验' }[Number(type)] || '文本逐字符对比';
  return { kind, label: PRESET_LABEL[kind], mode: Number(type) >= 2 ? 'answer' : 'code', compare, submit: [] };
};
exports.summarizeJudge = summarizeJudge;

// Submission-page flow summary: enough structure to draw the judge pipeline
// (compile products → per-case steps → verdict source) without leaking
// compile commands or asset contents. Shown to anyone who can view the
// submission — the judge log already exposes the same step ids/pipes.
// `langName` (the submission's language) resolves per-language compile steps so
// the drawing matches what actually ran.
const summarizeProfileFlow = (raw, langName = null) => {
  if (!raw) return null;
  try {
    const profile = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!profile || typeof profile !== 'object') return null;
    const perCase = (profile.run && profile.run.perCase) || [];
    const pipeGroups = perCase.filter((s) => s && s.kind === 'pipeGroup');
    const compile = (Array.isArray(profile.compile) ? profile.compile : []).map((c) => {
      const plan = resolveCompileStep(c, profile, langName);
      return {
        id: c && c.id,
        auto: plan.kind === 'auto',
        unsupported: plan.kind === 'unsupported',
        inputs: plan.kind === 'custom' ? plan.inputs.slice(0, 8) : [],
      };
    });
    const steps = perCase.map((s) => {
      if (!s || typeof s !== 'object') return null;
      if (s.kind === 'exec') {
        return {
          kind: 'exec', id: s.id, exec: s.exec,
          stdin: s.stdin && s.stdin.from != null ? s.stdin.from : (typeof s.stdin === 'string' ? s.stdin : 'case.input'),
        };
      }
      if (s.kind === 'check') {
        return {
          kind: 'check', id: s.id, checker: s.checker,
          args: Array.isArray(s.args) ? s.args.map((a) => (typeof a === 'string' ? a : '(literal)')) : [],
        };
      }
      if (s.kind === 'pipeGroup') {
        return {
          kind: 'pipeGroup', id: s.id,
          members: (s.members || []).map((m) => ({ id: m && m.id, exec: m && m.exec })),
          pipes: (s.pipes || []).map((p) => ({ from: String(p && p.from || ''), to: String(p && p.to || '') })),
          verdictFrom: s.verdictFrom, chargeTimeTo: s.chargeTimeTo,
        };
      }
      return { kind: String(s.kind || 'unknown'), id: s.id };
    }).filter(Boolean);
    return {
      preset: profile.preset || 'custom',
      submitMode: (profile.submit && profile.submit.mode) || 'code',
      submitFiles: ((profile.submit && profile.submit.files) || []).map((f) => ({
        label: (f && (f.label || slotDisplayName(f.name))) || '文件',
        name: (f && slotDisplayName(f.name)) || null, kind: f && f.kind,
      })),
      pipeGroupCount: pipeGroups.length,
      interactive: ['interactive', 'communication'].includes(profile.preset) || pipeGroups.length > 0,
      compile,
      steps,
    };
  } catch (_) {
    return null;
  }
};
exports.summarizeProfileFlow = summarizeProfileFlow;

// ============================================================================
// Validation
// ============================================================================
const validateRef = (ref, seenSteps, errors, where) => {
  if (ref && typeof ref === 'object') {
    if (typeof ref.literal !== 'string') errors.push(`${where}: literal 必须是字符串`);
    return;
  }
  if (typeof ref !== 'string') { errors.push(`${where}: 引用格式非法`); return; }
  if (['case.input', 'case.answer', 'submit.answer'].includes(ref)) return;
  if (ref.startsWith('asset:')) {
    if (badName(ref.slice(6))) errors.push(`${where}: 资产名非法 (${ref})`);
    return;
  }
  const m = REF_STEP_RE.exec(ref);
  if (m) {
    if (!seenSteps.has(m[1])) errors.push(`${where}: 引用了未在之前出现的步骤 step:${m[1]}`);
    return;
  }
  errors.push(`${where}: 未知引用 ${ref}`);
};

const validateLimits = (limits, errors, where) => {
  if (limits == null) return;
  if (typeof limits !== 'object') { errors.push(`${where}: limits 非法`); return; }
  const t = limits.time;
  if (t !== 'problem' && t !== undefined) {
    if (typeof t !== 'number' || t <= 0 || t > HARD_TIME_MS) errors.push(`${where}: time 应为 'problem' 或 1..${HARD_TIME_MS}ms`);
  }
  const m = limits.mem;
  if (m !== 'problem' && m !== undefined) {
    if (typeof m !== 'number' || m <= 0 || m > HARD_MEM_MB) errors.push(`${where}: mem 应为 'problem' 或 1..${HARD_MEM_MB}MB`);
  }
};

const validateCommand = (cmd, errors, where) => {
  if (cmd === 'auto') return;
  if (!Array.isArray(cmd) || !cmd.length) { errors.push(`${where}: command 应为 'auto' 或非空 argv 数组`); return; }
  if (cmd.some((a) => typeof a !== 'string')) { errors.push(`${where}: command 参数必须都是字符串`); return; }
  const base = path.basename(cmd[0]);
  if (!COMPILER_ALLOW.has(base)) errors.push(`${where}: 不允许的编译器 ${cmd[0]}（白名单: ${[...COMPILER_ALLOW].join(', ')}）`);
};

// A per-language field is either one value for every language, or a map keyed by
// language name (plus '*' = 其他语言). Keys must be languages the judge knows.
const validateLangMapKeys = (value, errors, where) => {
  if (!isLangMap(value)) return;
  const keys = Object.keys(value);
  if (!keys.length) { errors.push(`${where}: 按语言配置不能为空`); return; }
  for (const k of keys) {
    if (k !== ANY_LANG && !LANG_NAMES.includes(k)) {
      errors.push(`${where}: 未知语言 ${k}（可用: ${LANG_NAMES.join(', ')}, ${ANY_LANG}）`);
    }
  }
};

const validateStringList = (value, errors, where) => {
  if (value == null) return;
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || !v)) {
    errors.push(`${where}: 必须是非空字符串数组`);
  }
};

// Concrete filenames a submit slot can materialize to (a mapped primary slot has
// one per language). Used to build the "可作为编译输入的文件名" set.
const slotNames = (name) => {
  if (typeof name === 'string') return name ? [name] : [];
  if (isLangMap(name)) return Object.values(name).filter((v) => typeof v === 'string' && v);
  return [];
};

// `opts.existingAssets` = 磁盘上真实存在的资产名（listAssetsOf）。资产可以不经过
// 设计器落到 data/<pid>/assets（AI 出题写 std.cpp / ai-generator.cpp、数据 ZIP 里
// 带的 checker、hack 用的 std.cpp…），它们不在 profile.assets 里，但 worker 编译时
// 是直接按文件名去磁盘读的——所以只要文件在，就允许被编译步骤引用。
const validateProfile = (profile, opts = {}) => {
  const errors = [];
  const existingAssets = Array.isArray(opts.existingAssets) ? opts.existingAssets : [];
  if (!profile || typeof profile !== 'object') return { ok: false, errors: ['profile 不是对象'] };
  if (profile.version !== PROFILE_VERSION) errors.push(`version 必须为 ${PROFILE_VERSION}`);

  // submit
  const submit = profile.submit || {};
  const mode = submit.mode || 'code';
  if (!['code', 'answer'].includes(mode)) errors.push(`submit.mode 非法: ${mode}`);
  const files = Array.isArray(submit.files) ? submit.files : [];
  if (mode === 'code' && !files.length) errors.push('submit.files 至少要有一个文件槽');
  if (files.length > MAX_SUBMIT_FILES) errors.push(`submit.files 最多 ${MAX_SUBMIT_FILES} 个`);
  // Only the first source slot may omit name (it is materialized using the
  // selected language's default source filename). Every other slot must be
  // named so it can be persisted in submissionFile and referenced by compile.
  const primarySourceIndex = files.findIndex((f) => f && f.kind === 'source');
  // submit 文件名（可空=按语言，主槽可按语言映射）+ 资产名共同构成
  // 「可作为编译输入」的文件名集合
  const inputNames = new Set();
  let sourceCount = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!f || typeof f !== 'object') { errors.push(`submit 文件槽 ${i + 1} 非法`); continue; }
    if (!['source', 'file'].includes(f.kind)) errors.push(`submit 文件槽 kind 非法: ${f && f.kind}`);
    if (f.kind === 'source') sourceCount++;
    const mapped = isLangMap(f.name);
    // 只有主代码槽可以按语言命名——附加槽的文件名是 submissionFile 的主键，必须固定。
    if (mapped && !(f.kind === 'source' && i === primarySourceIndex)) {
      errors.push(`submit 文件槽 ${i + 1}: 只有主代码槽的文件名可以按语言配置`);
    } else if (mapped) {
      validateLangMapKeys(f.name, errors, `submit 文件槽 ${i + 1} 文件名`);
    }
    const concrete = slotNames(f.name);
    if (f.kind === 'file' && !concrete.length) errors.push(`submit 文件槽 ${i + 1} 是上传文件，必须填写文件名`);
    if (f.kind === 'source' && i !== primarySourceIndex && !concrete.length) errors.push(`submit 附加 source 文件槽 ${i + 1} 必须填写文件名`);
    for (const n of concrete) {
      if (badName(n)) errors.push(`submit 文件名非法: ${n}`);
      else if (inputNames.has(n) && !mapped) errors.push(`submit 文件名重复: ${n}`);
      else inputNames.add(n);
    }
    if (f.maxKB != null && (typeof f.maxKB !== 'number' || f.maxKB <= 0 || f.maxKB > 1024)) errors.push(`submit 文件槽 maxKB 非法`);
  }
  if (mode === 'code' && sourceCount === 0) errors.push('提交代码题至少要有一个 source 文件槽');

  // assets
  const assets = Array.isArray(profile.assets) ? profile.assets : [];
  for (const a of assets) {
    if (badName(a && a.name)) { errors.push(`assets 名非法: ${a && a.name}`); continue; }
    inputNames.add(a.name);
  }
  for (const name of existingAssets) if (!badName(name)) inputNames.add(name);

  // compile：把 inputs（submit 文件名 / `submit.main` / 资产名）按 command 编译成
  // 产物。每个字段都可以按语言分支，所以逐语言解析后再校验解析结果。
  const compile = Array.isArray(profile.compile) ? profile.compile : [];
  if (compile.length > MAX_COMPILE_STEPS) errors.push(`compile 步骤最多 ${MAX_COMPILE_STEPS}`);
  const compileIds = new Set();
  for (const c of compile) {
    if (badKey(c && c.id)) { errors.push(`compile.id 非法: ${c && c.id}`); continue; }
    if (compileIds.has(c.id)) errors.push(`compile.id 重复: ${c.id}`);
    compileIds.add(c.id);
    const where = `compile[${c.id}]`;
    for (const [field, value] of [['command', c.command], ['inputs', c.inputs],
      ['artifacts', c.artifacts], ['runArgs', c.runArgs]]) {
      validateLangMapKeys(value, errors, `${where}.${field}`);
    }
    if (!isLangMap(c.inputs)) validateStringList(c.inputs, errors, `${where}.inputs`);
    else for (const k of Object.keys(c.inputs)) validateStringList(c.inputs[k], errors, `${where}.inputs[${k}]`);
    if (!isLangMap(c.artifacts)) validateStringList(c.artifacts, errors, `${where}.artifacts`);
    else for (const k of Object.keys(c.artifacts)) validateStringList(c.artifacts[k], errors, `${where}.artifacts[${k}]`);
    if (!isLangMap(c.runArgs)) validateStringList(c.runArgs, errors, `${where}.runArgs`);
    else for (const k of Object.keys(c.runArgs)) validateStringList(c.runArgs[k], errors, `${where}.runArgs[${k}]`);

    let usable = 0;
    for (const langName of LANG_NAMES) {
      const plan = resolveCompileStep(c, profile, langName);
      if (plan.kind === 'unsupported') continue;   // 该语言不支持 → 体检提示，不是错误
      usable++;
      if (plan.kind === 'auto') continue;
      const at = `${where}（${langName}）`;
      validateCommand(plan.command, errors, at);
      if (!plan.inputs.length) errors.push(`${at}: inputs 为空（固定命令需指定输入文件）`);
      // 解析后的文件名必须是资产、已声明的提交文件名，或该语言下选手主代码的文件名
      const known = new Set([...inputNames, primarySourceName(profile, langName)]);
      for (const n of plan.inputs) {
        if (!known.has(n)) errors.push(`${at}: 输入文件 ${n} 不在提交文件/资产中`);
      }
      for (const n of plan.artifacts) {
        if (badName(n)) errors.push(`${at}: 产物文件名非法 ${n}`);
      }
      if (!plan.runArgs.length) errors.push(`${at}: 运行命令为空`);
    }
    if (!usable) errors.push(`${where}: 没有任何语言可用的编译命令`);
  }
  // 产物即 compile.id；run 步骤通过 exec/exec-成员引用它
  const canExec = (name) => compileIds.has(name);

  // run.perCase
  const perCase = (profile.run && Array.isArray(profile.run.perCase)) ? profile.run.perCase : [];
  if (mode === 'code' && !perCase.length) errors.push('run.perCase 至少要有一个步骤');
  if (perCase.length > MAX_RUN_STEPS) errors.push(`run.perCase 步骤最多 ${MAX_RUN_STEPS}`);
  const seenSteps = new Set();
  const stepIds = new Set();
  for (const s of perCase) {
    const id = s && s.id;
    if (badKey(id)) { errors.push(`run 步骤 id 非法: ${id}`); continue; }
    if (stepIds.has(id)) errors.push(`run 步骤 id 重复: ${id}`);
    stepIds.add(id);
    const where = `run[${id}]`;
    switch (s.kind) {
      case 'exec':
        if (!canExec(s.exec)) errors.push(`${where}: exec 引用了未声明的编译产物 ${s.exec}`);
        validateRef(s.stdin == null ? 'case.input' : s.stdin.from || s.stdin, seenSteps, errors, `${where}.stdin`);
        validateLimits(s.limits, errors, where);
        break;
      case 'check':
        if (!(s.checker === 'default' || (typeof s.checker === 'string' && (s.checker.startsWith('asset:') || canExec(s.checker)))))
          errors.push(`${where}: checker 非法 ${s.checker}`);
        for (let i = 0; i < (s.args || []).length; i++) validateRef(s.args[i], seenSteps, errors, `${where}.args[${i}]`);
        break;
      case 'pipeGroup': {
        const members = Array.isArray(s.members) ? s.members : [];
        if (members.length < 2) errors.push(`${where}: pipeGroup 至少 2 个成员`);
        const memIds = new Set();
        for (const m of members) {
          if (badKey(m && m.id)) { errors.push(`${where}: 成员 id 非法`); continue; }
          memIds.add(m.id);
          if (!canExec(m.exec)) errors.push(`${where}: 成员 ${m.id} exec 引用了未声明的产物 ${m.exec}`);
          validateLimits(m.limits, errors, `${where}.${m.id}`);
        }
        // Each (member.fd) endpoint participates in exactly one pipe (one fd can
        // only be one end of one pipe). Duplicate ⇒ the old communication bug of
        // two solutions writing into the manager's single stdin. fd may be a name
        // (stdin/stdout/stderr) or a raw number (manager extra fds for >2 members).
        const seenEndpoints = new Set();
        for (const p of (s.pipes || [])) {
          for (const end of ['from', 'to']) {
            const ep = String(p && p[end] || '');
            const mm = /^([A-Za-z0-9_-]+)\.(stdin|stdout|stderr|\d{1,3})$/.exec(ep);
            if (!mm || !memIds.has(mm[1])) { errors.push(`${where}: 管道端点非法 ${ep}`); continue; }
            if (seenEndpoints.has(ep)) errors.push(`${where}: 管道端点 ${ep} 重复（一个 fd 只能接一条管道）`);
            seenEndpoints.add(ep);
          }
        }
        if (!memIds.has(s.verdictFrom)) errors.push(`${where}: verdictFrom 非成员 ${s.verdictFrom}`);
        const chargeTargets = s.chargeTimeTo == null
          ? []
          : Array.isArray(s.chargeTimeTo) ? s.chargeTimeTo : [s.chargeTimeTo];
        const seenChargeTargets = new Set();
        for (const target of chargeTargets) {
          if (!memIds.has(target)) errors.push(`${where}: chargeTimeTo 非成员 ${target}`);
          if (seenChargeTargets.has(target)) errors.push(`${where}: chargeTimeTo 成员重复 ${target}`);
          seenChargeTargets.add(target);
        }
        break;
      }
      default:
        errors.push(`${where}: 未知步骤 kind=${s.kind}`);
    }
    seenSteps.add(id);
  }

  return { ok: errors.length === 0, errors };
};
exports.validateProfile = validateProfile;

// ============================================================================
// HTTP handlers
// ============================================================================
const listAssetsOf = (pid) => {
  const out = [];
  const topLevelChecker = assetAbs(pid, 'checker.cpp');
  if (fs.existsSync(topLevelChecker)) {
    const st = fs.statSync(topLevelChecker);
    out.push({ name: 'checker.cpp', size: st.size, mtime: st.mtimeMs });
  }
  const dir = assetsDir(pid);
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (badName(name)) continue;
      const full = path.join(dir, name);
      if (!fs.statSync(full).isFile()) continue;
      const st = fs.statSync(full);
      out.push({ name, size: st.size, mtime: st.mtimeMs });
    }
  }
  return out;
};
exports.listAssetsOf = listAssetsOf;

exports.getJudgeProfile = handler(async (req, res) => {
  const { pid } = req.body;
  if (!(await problemAuth(req, pid)).manage) return res.status(403).end('403 Forbidden');
  await ensureLanguageIds(db).catch(() => {});   // 语言位号取自 languages 表
  const row = await db.one('SELECT type, judgeProfile, lang FROM problem WHERE pid=?', [pid]);
  if (!row) return fail(res, '题目不存在');

  let profile = null;
  let stored = false;
  if (row.judgeProfile) {
    try { profile = JSON.parse(row.judgeProfile); stored = true; } catch (_) { profile = null; }
  }
  if (!profile) profile = buildPreset(typeToPresetId(row.type));
  return ok(res, {
    data: {
      profile, stored, typeId: row.type, assets: listAssetsOf(pid),
      // 设计器要画「本题支持哪些语言」，以及每种语言下选手主文件叫什么
      // id 用数据库里的真实 id（掩码就是按它算的），别用 LANGUAGE_ROWS 的默认 id。
      langs: languageRows().map((r) => ({
        id: r.id, name: r.name, des: r.des,
        enabled: !!(languageBit(r.name) & (row.lang || 0)),
        supported: profileLanguageNames(profile).includes(r.name),
        sourceName: primarySourceName(profile, r.name),                 // 当前配置下的实际文件名
        defaultSourceName: primarySourceName({ submit: { files: [] } }, r.name), // 该语言的默认文件名
      })),
    },
  });
});

// M5 profile 体检: validate the problem's effective profile + check its assets
// exist. Drives the 数据体检 tab and the pre-flip audit. Manage-gated.
exports.getJudgeHealth = handler(async (req, res) => {
  const { pid } = req.body;
  if (!(await problemAuth(req, pid)).manage) return res.status(403).end('403 Forbidden');
  await ensureLanguageIds(db).catch(() => {});   // 语言位号取自 languages 表
  const row = await db.one('SELECT type, judgeProfile, lang FROM problem WHERE pid=?', [pid]);
  if (!row) return fail(res, '题目不存在');
  let profile = null;
  let stored = false;
  if (row.judgeProfile) { try { profile = JSON.parse(row.judgeProfile); stored = true; } catch (_) { profile = null; } }
  if (!profile) profile = profileForType(row.type);
  const assets = listAssetsOf(pid).map((a) => a.name);
  const health = profileHealth(profile, assets, row.lang);
  return ok(res, { data: { ...health, stored, preset: profile.preset, typeId: row.type } });
});

// Return a fresh starter profile for a preset id (no persistence). Lets the
// designer apply presets without duplicating PRESETS on the client.
exports.getJudgePreset = handler(async (req, res) => {
  const { pid } = req.body;
  if (!(await problemAuth(req, pid)).manage) return res.status(403).end('403 Forbidden');
  const id = String(req.body.preset || 'traditional');
  if (!PRESETS[id]) return fail(res, '未知预设');
  return ok(res, { data: buildPreset(id) });
});

exports.saveJudgeProfile = handler(async (req, res) => {
  const { pid } = req.body;
  const profile = req.body.profile;
  if (!(await problemAuth(req, pid)).manage) return res.status(403).end('403 Forbidden');
  const { ok: valid, errors } = validateProfile(profile,
    { existingAssets: listAssetsOf(pid).map((a) => a.name) });
  if (!valid) return fail(res, '配置校验失败: ' + errors.slice(0, 5).join('；'));
  const serialized = JSON.stringify(profile);
  if (serialized.length > MAX_PROFILE_BYTES) return fail(res, '配置过大');

  const type = presetToType(profile);
  const r = await db.query('UPDATE problem SET judgeProfile=?, type=? WHERE pid=?', [serialized, type, pid]);
  if (!r.affectedRows) return fail(res, '题目不存在或更新失败');
  recordEvent(req, 'problem.saveJudgeProfile', { pid, preset: profile.preset });
  return ok(res, { typeId: type });
});

exports.listAssets = handler(async (req, res) => {
  const { pid } = req.body;
  if (!(await problemAuth(req, pid)).manage) return res.status(403).end('403 Forbidden');
  return ok(res, { data: listAssetsOf(pid) });
});

exports.getAsset = handler(async (req, res) => {
  const { pid } = req.body;
  const name = req.body.name;
  if (!(await problemAuth(req, pid)).manage) return res.status(403).end('403 Forbidden');
  if (badName(name)) return fail(res, '资产名非法');
  const abs = assetAbs(pid, name);
  if (!fs.existsSync(abs)) return ok(res, { data: { name, content: '', missing: true } });
  if (fs.statSync(abs).size > MAX_ASSET_BYTES) return fail(res, '资产过大');
  const content = await getFile(assetRel(pid, name));
  return ok(res, { data: { name, content: content || '', missing: false } });
});

exports.saveAsset = handler(async (req, res) => {
  const { pid } = req.body;
  const name = req.body.name;
  const content = req.body.content;
  if (!(await problemAuth(req, pid)).manage) return res.status(403).end('403 Forbidden');
  if (badName(name)) return fail(res, '资产名非法');
  if (typeof content !== 'string') return fail(res, '资产内容非法');
  if (content.length > MAX_ASSET_BYTES) return fail(res, '资产过大（上限 1MB）');
  fs.mkdirSync(name === 'checker.cpp' ? dataDir(pid) : assetsDir(pid), { recursive: true });
  await setFile(assetRel(pid, name), content);
  await storage.mirrorProblemData(pid, dataDir(pid));
  recordEvent(req, 'problem.saveAsset', { pid, name });
  return ok(res);
});

exports.renameAsset = handler(async (req, res) => {
  const { pid } = req.body;
  const oldName = req.body.oldName || req.body.name;
  const newName = req.body.newName;
  if (!(await problemAuth(req, pid)).manage) return res.status(403).end('403 Forbidden');
  if (badName(oldName) || badName(newName)) return fail(res, '资产名非法');
  if (oldName === newName) return ok(res, { data: listAssetsOf(pid) });
  const oldAbs = assetAbs(pid, oldName);
  const newAbs = assetAbs(pid, newName);
  if (!fs.existsSync(oldAbs)) return fail(res, '资产不存在');
  if (fs.existsSync(newAbs)) return fail(res, '目标资产已存在');
  fs.mkdirSync(newName === 'checker.cpp' ? dataDir(pid) : assetsDir(pid), { recursive: true });
  fs.renameSync(oldAbs, newAbs);
  await renameAssetInProfile(pid, oldName, newName);
  await storage.mirrorProblemData(pid, dataDir(pid));
  recordEvent(req, 'problem.renameAsset', { pid, oldName, newName });
  return ok(res, { data: listAssetsOf(pid) });
});

exports.downloadAsset = handler(async (req, res) => {
  const pid = req.query.pid;
  const name = req.query.name;
  if (!(await problemAuth(req, pid)).manage) return res.status(403).end('403 Forbidden');
  if (badName(name)) return fail(res, '资产名非法');
  const abs = assetAbs(pid, name);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return fail(res, '资产不存在', 404);
  recordEvent(req, 'problem.downloadAsset', { pid, name });
  return res.download(abs, name);
});

exports.deleteAsset = handler(async (req, res) => {
  const { pid } = req.body;
  const name = req.body.name;
  if (!(await problemAuth(req, pid)).manage) return res.status(403).end('403 Forbidden');
  if (badName(name)) return fail(res, '资产名非法');
  const abs = assetAbs(pid, name);
  if (fs.existsSync(abs)) fs.rmSync(abs);
  await storage.mirrorProblemData(pid, dataDir(pid));
  recordEvent(req, 'problem.deleteAsset', { pid, name });
  return ok(res);
});
