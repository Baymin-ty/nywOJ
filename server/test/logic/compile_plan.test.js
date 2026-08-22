// =============================================================================
// 多语言编译配置（logic 层，纯函数，不碰 DB/沙箱）。
// 核心断言：
//   · 每个预设都能通过校验，并且「支持的语言」= 编译步骤真正配了命令的语言。
//   · `submit.main` / `{source}` / `{output}` 按语言解析成真实文件名与 argv。
//   · 按语言分支的 command / inputs / artifacts / runArgs 各自回退到 '*'。
//   · 非法配置（未知语言键、白名单外编译器、未声明的输入、附加槽按语言命名）被挡。
//
//   node test/logic/compile_plan.test.js
// =============================================================================
const path = require('path');
process.chdir(path.join(__dirname, '..', '..'));

const {
  resolveCompileStep, primarySourceName, profileLanguageNames, profileLangMask, cacheSlot,
} = require('../../api/judge/compilePlan');
const { buildPreset, validateProfile, profileHealth } = require('../../api/problem/judgeProfile');
const { refreshLanguageIds, languageId } = require('../../api/judge/languages');

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`  ok  ${n}`); };
const ko = (n, m) => { fail++; console.log(`  FAIL ${n} -- ${m}`); };
const assert = (c, n) => (c ? ok(n) : ko(n, 'assertion failed'));
const assertEq = (a, b, n) => (a === b ? ok(n) : ko(n, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`));
const assertDeep = (a, b, n) => assertEq(JSON.stringify(a), JSON.stringify(b), n);

// 一份「C++ 头文件 + Python 模块」双语言函数题，代表出题人手写的目标形态
const dualFunctionProfile = () => ({
  version: 1, preset: 'function',
  submit: { mode: 'code', files: [{ label: '你的实现', kind: 'source', maxKB: 100,
    name: { 'C++': 'solution.h', Python3: 'solution.py' } }] },
  assets: [
    { name: 'grader.cpp', role: 'grader', lang: 'C++' },
    { name: 'problem.h', role: 'header' },
    { name: 'grader.py', role: 'grader', lang: 'Python3' },
  ],
  compile: [{
    id: 'prog',
    command: {
      // 故意用带版本号的老写法：数据库里存量 profile 就长这样，必须一直能通过校验
      'C++': ['/usr/bin/g++-9', '-O2', '-std=c++14', 'grader.cpp', '-o', '{output}'],
      Python3: ['python3', '-m', 'py_compile', 'grader.py'],
    },
    inputs: {
      'C++': ['grader.cpp', 'problem.h', 'submit.main'],
      Python3: ['grader.py', 'submit.main'],
    },
    artifacts: { Python3: ['grader.py', '{source}'] },
    runArgs: { Python3: ['python3', 'grader.py'] },
  }],
  run: { perCase: [
    { id: 'run', kind: 'exec', exec: 'prog', args: [], stdin: { from: 'case.input' },
      limits: { time: 'problem', mem: 'problem' }, capture: ['stdout', 'stderr'] },
    { id: 'check', kind: 'check', checker: 'default', args: ['case.input', 'step:run.stdout', 'case.answer'] },
  ] },
});

const run = () => {
  // ---- 预设 ----
  for (const id of ['traditional', 'spj', 'answer', 'answer-spj', 'function', 'interactive', 'communication']) {
    const v = validateProfile(buildPreset(id));
    assert(v.ok, `预设 ${id} 通过校验${v.ok ? '' : ': ' + v.errors.join('；')}`);
  }
  assertDeep(profileLanguageNames(buildPreset('traditional')), ['C++', 'Python3', 'C'], '传统题支持全部语言');
  assertDeep(profileLanguageNames(buildPreset('interactive')), ['C++', 'Python3', 'C'],
    '交互题：interactor 是固定 C++ 命令，不限制选手语言');
  assertDeep(profileLanguageNames(buildPreset('function')), ['C++'], '函数题预设起始只支持 C++');
  assertDeep(profileLanguageNames(buildPreset('communication')), ['C++'], '通信题预设起始只支持 C++');

  // ---- auto 编译 + 按语言默认文件名 ----
  const trad = buildPreset('traditional');
  assertEq(primarySourceName(trad, 'C++'), 'main.cpp', 'C++ 主文件名 = main.cpp');
  assertEq(primarySourceName(trad, 'Python3'), 'main.py', 'Python3 主文件名 = main.py');
  assertEq(resolveCompileStep(trad.compile[0], trad, 'Python3').kind, 'auto', 'traditional 走 auto 编译');

  // ---- 函数题预设：submit.main 解析成语言对应的文件名 ----
  const fn = buildPreset('function');
  const fnCpp = resolveCompileStep(fn.compile[0], fn, 'C++');
  assertEq(fnCpp.kind, 'custom', '函数题 C++ 走自定义命令');
  assertDeep(fnCpp.inputs, ['grader.cpp', 'problem.h', 'solution.h'], 'submit.main → solution.h');
  assertDeep(fnCpp.command.slice(-2), ['-o', 'prog'], '{output} → 产物名 prog');
  assertDeep(fnCpp.artifacts, ['prog'], '默认产物 = 步骤 id');
  assertDeep(fnCpp.runArgs, ['prog'], '默认运行命令 = 产物');
  assertEq(resolveCompileStep(fn.compile[0], fn, 'Python3').kind, 'unsupported', '函数题预设拒绝 Python3');

  // ---- 双语言函数题 ----
  const dual = dualFunctionProfile();
  const dv = validateProfile(dual);
  assert(dv.ok, `双语言函数题通过校验${dv.ok ? '' : ': ' + dv.errors.join('；')}`);
  assertDeep(profileLanguageNames(dual), ['C++', 'Python3'], '双语言函数题支持 C++ / Python3');
  const py = resolveCompileStep(dual.compile[0], dual, 'Python3');
  assertDeep(py.inputs, ['grader.py', 'solution.py'], 'Python3 分支输入');
  assertDeep(py.artifacts, ['grader.py', 'solution.py'], 'Python3 产物带上解释型语言的源文件');
  assertDeep(py.runArgs, ['python3', 'grader.py'], 'Python3 运行命令');
  assertEq(resolveCompileStep(dual.compile[0], dual, 'C').kind, 'unsupported', '没有分支的 C 被判定不支持');

  // ---- '*' 回退 ----
  const starProfile = {
    version: 1, preset: 'custom',
    submit: { mode: 'code', files: [{ label: '你的代码', kind: 'source', maxKB: 100 }] },
    assets: [{ name: 'grader.cpp', role: 'grader' }],
    compile: [{ id: 'prog', command: { 'C++': ['g++', 'grader.cpp', '{source}', '-o', '{output}'], '*': 'auto' },
      inputs: { 'C++': ['grader.cpp', 'submit.main'] } }],
    run: { perCase: [
      { id: 'run', kind: 'exec', exec: 'prog', args: [], stdin: { from: 'case.input' }, limits: {} },
      { id: 'check', kind: 'check', checker: 'default', args: ['case.input', 'step:run.stdout', 'case.answer'] },
    ] },
  };
  const sv = validateProfile(starProfile);
  assert(sv.ok, `'*' 回退配置通过校验${sv.ok ? '' : ': ' + sv.errors.join('；')}`);
  assertEq(resolveCompileStep(starProfile.compile[0], starProfile, 'Python3').kind, 'auto', "Python3 命中 '*': auto");
  assertDeep(resolveCompileStep(starProfile.compile[0], starProfile, 'C++').inputs,
    ['grader.cpp', 'main.cpp'], "C++ 分支 submit.main → 语言默认名");
  assertDeep(profileLanguageNames(starProfile), ['C++', 'Python3', 'C'], "有 '*' 分支时全语言可用");

  // ---- 编译器名字：新预设用 g++，老库里的 /usr/bin/g++-9 仍要放行 ----
  assertEq(fnCpp.command[0], 'g++', '预设用不带版本号的 g++');
  const legacyCmd = dualFunctionProfile();
  legacyCmd.compile[0].command['C++'] = ['/usr/bin/g++-9', '-O2', 'grader.cpp', '-o', '{output}'];
  assert(validateProfile(legacyCmd).ok, '存量的 /usr/bin/g++-9 命令仍能通过校验');
  const legacyGcc = dualFunctionProfile();
  legacyGcc.compile[0].command['C++'] = ['/usr/bin/gcc-9', '-O2', 'grader.cpp', '-o', '{output}'];
  assert(validateProfile(legacyGcc).ok, '存量的 /usr/bin/gcc-9 命令仍能通过校验');

  // ---- 缓存槽：按语言分支的步骤不共用一个槽 ----
  assertEq(cacheSlot(trad.compile[0], 'C++'), 'main', '语言无关步骤沿用旧缓存槽');
  assertEq(cacheSlot(dual.compile[0], 'Python3'), 'prog@Python3', '按语言步骤各占一个缓存槽');

  // ---- 体检：语言覆盖告警 ----
  const health = profileHealth(fn, ['grader.cpp', 'problem.h'], (1 << 1) | (1 << 2)); // C++ + Python3
  assert(health.ok, `函数题体检通过${health.ok ? '' : ': ' + health.errors.join('；')}`);
  assert(health.warnings.some((w) => w.includes('Python3')), '体检提示未覆盖的 Python3');
  assertDeep(health.languages, ['C++'], '体检回报支持的语言');

  // ---- 非法配置 ----
  const bad = (mutate, name, needle) => {
    const p = dualFunctionProfile();
    mutate(p);
    const r = validateProfile(p);
    if (r.ok) return ko(name, '本该报错却通过了');
    if (needle && !r.errors.some((e) => e.includes(needle))) {
      return ko(name, `错误信息里没有 ${needle}: ${r.errors.join('；')}`);
    }
    return ok(name);
  };
  bad((p) => { p.compile[0].command.Ruby = ['ruby']; }, '拒绝未知语言键', '未知语言');
  bad((p) => { p.compile[0].command['C++'] = ['bash', '-c', 'rm -rf /']; }, '拒绝白名单外编译器', '不允许的编译器');
  bad((p) => { p.compile[0].inputs['C++'] = ['nope.cpp']; }, '拒绝未声明的输入文件', '不在提交文件');
  bad((p) => {
    p.submit.files.push({ kind: 'source', label: '附加', name: { 'C++': 'extra.cpp' } });
  }, '附加槽不允许按语言命名', '只有主代码槽');
  bad((p) => { p.compile[0].command = {}; }, '空的按语言配置被拒', '不能为空');

  // ---- 磁盘上已存在的资产可以直接作为编译输入 ----
  // AI 出题写的 std.cpp、数据 ZIP 带进来的 checker 都不在 profile.assets 里，
  // 但 worker 编译时是照文件名去磁盘读的，配置里引用它们必须是合法的。
  const undeclared = dualFunctionProfile();
  undeclared.compile[0].inputs['C++'] = ['grader.cpp', 'problem.h', 'std.cpp', 'submit.main'];
  assert(!validateProfile(undeclared).ok, '既没登记又不在磁盘上的输入仍然被拒');
  assert(validateProfile(undeclared, { existingAssets: ['std.cpp'] }).ok,
    '磁盘上真实存在的资产可以作为编译输入');
  assert(profileHealth(undeclared, ['grader.cpp', 'problem.h', 'grader.py', 'std.cpp']).ok,
    '体检同样认可磁盘上的资产');

  // ---- 语言掩码按数据库里的 languages.id 算 ----
  // 生产库的 id 3 被历史语言占着，C 落在 id 4；按本文件的默认 id 算掩码，
  // 题目开了 C11 也会被判成「非法语言」。
  const fakeDb = (rows) => ({ query: async () => rows });
  return refreshLanguageIds(fakeDb([
    { id: 1, name: 'C++' }, { id: 2, name: 'Python3' },
    { id: 3, name: 'Baltamatica' }, { id: 4, name: 'C' },
  ])).then(async () => {
    assertEq(languageId('C'), 4, 'C 的 id 取自数据库');
    const mask = profileLangMask(buildPreset('traditional'));
    assert(!!(mask & (1 << 4)), '传统题掩码含数据库 id=4 的 C');
    assert(!(mask & (1 << 3)), '掩码不占用别的语言的位');
    // 题目开了 C++ + C11（掩码 = 1<<1 | 1<<4 = 18）→ 交集里 C 必须还在
    assertEq(18 & mask, 18, '题目允许的 C11 不会被评测流程掩码抹掉');
    const h = profileHealth(buildPreset('traditional'), [], 18);
    assertDeep(h.warnings, [], '体检不再把 C11 报成「未配置编译命令」');
    // 复原成默认 id，避免影响别的用例
    await refreshLanguageIds(fakeDb([
      { id: 1, name: 'C++' }, { id: 2, name: 'Python3' }, { id: 3, name: 'C' },
    ]));
  });
};

const finish = () => {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
};

Promise.resolve()
  .then(run)
  .catch((e) => ko('unexpected exception', (e && e.stack) || String(e)))
  .then(finish);
