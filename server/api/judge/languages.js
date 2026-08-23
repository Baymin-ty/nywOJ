// Single source of truth for every supported language.
//
// `name` MUST equal `languages.name` in the DB — that's the field the worker
// matches on. `syncLanguages(db)` keeps the DB catalog aligned with this file.
//
// Each entry describes:
//   sourceFile  : filename inside the sandbox to write the user's code into.
//   binary      : sandbox cache key for the artifact reused across cases. It is
//                 the ONLY file carried into the run sandbox — an executable for
//                 compiled languages, main.pyc for Python. 选手的源文件不进运行
//                 沙箱：程序能读到自己的源码的话，Quine 一类的题直接就作弊了。
//   compileArgs : argv handed to the sandbox as the compile step.
//   runArgs     : argv handed to the sandbox for each test case (the binary
//                 appears in inputFiles under its `binary` name).

const COMPILE_LIMITS = {
  limits: {
    cpuMs: 10_000,
    wallMs: 20_000,
    memoryMB: 512,
    stackMB: 512,
    processes: 50,
  },
};

// 编译期诊断输出上限。运行期用 64MB（选手程序的正常输出），但编译诊断 256KB
// 足够放下 3 条错误 + 模板展开；超过就是「编译炸弹」——比如几万条模板实例化
// 错误或 #warning 循环，目的就是撑爆日志和数据库。沙箱超过 max 会截断并把
// status 置为 Output Limit Exceeded，编译步骤据此判为 CE。
const COMPILE_OUTPUT_MAX = 256 * 1024;

// 存进 submission.compileResult 的编译信息上限（前端只是展示，用不着更多）。
const COMPILE_RESULT_MAX = 32 * 1024;

const DEFAULT_ENV = ['PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', 'HOME=/tmp'];

const stdioFiles = (stdin = { content: '' }, max = 64 * 1024 * 1024) => [
  stdin,
  { name: 'stdout', max },
  { name: 'stderr', max },
];

// 编译步骤专用 stdio：无 stdin，诊断输出按 COMPILE_OUTPUT_MAX 截断。
const compileStdioFiles = () => stdioFiles({ content: '' }, COMPILE_OUTPUT_MAX);

// gcc/g++ 抗滥用参数：最多报 3 条错误就停。默认是不限条数，一个坏模板/坏 include
// 能刷出几万条诊断，配合 COMPILE_OUTPUT_MAX 把「编译炸弹」挡在日志和 DB 之外。
// 没有加 -ftemplate-depth / -fconstexpr-depth：递归展开本来就被 10s CPU + 512MB
// 内存限死，压低深度反而会误伤正常的模板元编程。
const GCC_GUARD = ['-fmax-errors=3'];

const LANGUAGES = {
  'C': {
    sourceFile: 'main.c',
    binary: 'main',
    // C 没有模板/constexpr 展开，只需要错误条数上限
    compileArgs: ['gcc', '-O2', '-std=c11', '-DONLINE_JUDGE', '-fmax-errors=3', 'main.c', '-lm', '-o', 'main'],
    runArgs: ['main'],
  },
  'C++': {
    sourceFile: 'main.cpp',
    binary: 'main',
    // 用不带版本号的 `g++`（沙箱镜像里是 GCC 12）。历史上这里写死 /usr/bin/g++-9，
    // 镜像靠一条 g++-9 → g++ 的兼容软链兜着；那个软链保留给数据库里存量的
    // judgeProfile 命令，新代码不再依赖它。
    compileArgs: ['g++', '-O2', '-std=c++14', '-DONLINE_JUDGE', ...GCC_GUARD, 'main.cpp', '-o', 'main'],
    runArgs: ['main'],
  },
  'Python3': {
    sourceFile: 'main.py',
    // 产物是字节码而不是源码：运行阶段沙箱里只有 main.pyc，选手读不到自己的
    // 源文件（`open(__file__)` 拿到的是 pyc 二进制）。
    //   -b  把 main.pyc 直接写在旁边（默认会写进 __pycache__/main.cpython-XX.pyc）
    //   -q  平时不打印 "Compiling ..."，语法错误照常输出（走 stdout，CE 信息里含 stdout）
    // 直接 `python3 main.pyc` 执行字节码时解释器不会去校验源文件，源码缺席也能跑。
    binary: 'main.pyc',
    compileArgs: ['python3', '-m', 'compileall', '-b', '-q', 'main.py'],
    runArgs: ['python3', 'main.pyc'],
  },
};

// `id` 只是**新建**这张表时希望用的编号。老库里这个号可能已经被别的语言占着
// （生产库的 id 3 是历史遗留的 Baltamatica），syncLanguages 就只能给它另分配一个
// id —— 所以本文件的 id 不等于该部署数据库里的 id。
const LANGUAGE_ROWS = [
  { id: 1, name: 'C++', des: 'C++14', lang: 'cpp' },
  { id: 2, name: 'Python3', des: 'Python 3', lang: 'python' },
  { id: 3, name: 'C', des: 'C11', lang: 'c' },
];

const getLanguage = (name) => LANGUAGES[name] || null;

// ---- 语言 id 缓存 ----------------------------------------------------------
// 语言掩码（problem.lang / contest.lang / submission.lang）存的是 **数据库 id**
// 的位——前端的下拉、提交接口拿到的都是 languages.id。所以服务端凡是「按语言算
// 掩码」的地方都必须用数据库里的真实 id，用上面那份默认 id 会算错：C 在生产库
// 是 id 4，按默认 id 3 算出来的掩码永远和题目的 lang 对不上，C11 就成了「非法
// 语言」。这里缓存一份 name → id，启动时（syncLanguages）刷新一次。
const DEFAULT_LANG_IDS = new Map(LANGUAGE_ROWS.map((row) => [row.name, row.id]));
let langIds = new Map(DEFAULT_LANG_IDS);
let langIdsPromise = null;

// problem.lang 是有符号 INT：只有第 0..30 位能安全存放（1 << 31 是负数）。
const MAX_LANG_BIT = 30;

const languageId = (name) => {
  const id = langIds.get(name);
  return Number.isSafeInteger(id) ? id : null;
};

// 该语言在掩码里的位。id 超出可表示范围时返回 0（当作「没有位」），
// 免得算出负掩码把别的语言也带进来。
const languageBit = (name) => {
  const id = languageId(name);
  return id != null && id >= 0 && id <= MAX_LANG_BIT ? (1 << id) : 0;
};

// LANGUAGE_ROWS，但 id 换成本部署数据库里的真实 id。
const languageRows = () => LANGUAGE_ROWS.map((row) => ({ ...row, id: languageId(row.name) ?? row.id }));

// 新建题目默认允许的语言 = 评测流程支持的全部语言。写成掩码常量会跟着
// languages.id 漂（老库里 C 是 4、新库是 3），所以每次按当前 id 现算。
const defaultLangMask = () => LANGUAGE_ROWS.reduce((mask, row) => mask | languageBit(row.name), 0);

const refreshLanguageIds = async (db) => {
  const rows = await db.query('SELECT id,name FROM languages');
  const next = new Map(DEFAULT_LANG_IDS);
  for (const row of rows || []) {
    const id = Number(row && row.id);
    if (row && typeof row.name === 'string' && Number.isSafeInteger(id)) next.set(row.name, id);
  }
  langIds = next;
  return langIds;
};

// 幂等：第一次调用去数据库读，之后复用。失败不缓存，下次再试（此时仍用默认 id）。
const ensureLanguageIds = (db) => {
  if (!langIdsPromise) {
    langIdsPromise = refreshLanguageIds(db).catch((err) => { langIdsPromise = null; throw err; });
  }
  return langIdsPromise;
};

const syncLanguages = async (db) => {
  for (const row of LANGUAGE_ROWS) {
    const existing = await db.one('SELECT id FROM languages WHERE name=?', [row.name]);
    if (existing) {
      await db.query('UPDATE languages SET des=?,lang=? WHERE id=?', [row.des, row.lang, existing.id]);
      continue;
    }
    const occupied = await db.one('SELECT id FROM languages WHERE id=?', [row.id]);
    if (!occupied) {
      await db.query('INSERT INTO languages(id,name,des,lang) VALUES (?,?,?,?)', [row.id, row.name, row.des, row.lang]);
    } else {
      await db.query('INSERT INTO languages(name,des,lang) VALUES (?,?,?)', [row.name, row.des, row.lang]);
    }
  }
  langIdsPromise = refreshLanguageIds(db);
  await langIdsPromise;
};

module.exports = {
  COMPILE_LIMITS,
  COMPILE_OUTPUT_MAX,
  COMPILE_RESULT_MAX,
  GCC_GUARD,
  DEFAULT_ENV,
  stdioFiles,
  compileStdioFiles,
  LANGUAGES,
  LANGUAGE_ROWS,
  MAX_LANG_BIT,
  languageId,
  languageBit,
  languageRows,
  defaultLangMask,
  refreshLanguageIds,
  ensureLanguageIds,
  getLanguage,
  syncLanguages,
};
