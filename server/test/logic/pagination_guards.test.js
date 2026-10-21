// 分页参数与启动密钥的边界回归（logic 层，纯逻辑无 DB）。
//   node test/logic/pagination_guards.test.js
//
// 覆盖 review 2026-10 的第一批修复：
//   - paginate 不接受负值/超大 pageSize（曾拼出 `LIMIT -5` 并被回显 SQL 错误）
//   - paginate 的默认值与 pageSize 上限一致，pageId 有硬上限
//   - sessionSecret / storage 在密钥缺失时拒绝启动，而不是回退到公开常量
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
process.chdir(path.join(__dirname, '..', '..'));

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`  ok  ${n}`); };
const ko = (n, m) => { fail++; console.log(`  FAIL ${n} -- ${m}`); };
const check = (name, fn) => {
  try { fn(); ok(name); } catch (e) { ko(name, e.message); }
};

const { paginate } = require('../../db/util');
const asReq = (body) => ({ body });

check('负 pageSize 回落到默认值', () => {
  assert.deepStrictEqual(paginate(asReq({ pageSize: '-5' })), { pageId: 1, pageSize: 20, offset: 0, limit: 20 });
});

check('0 / 非数字 pageSize 回落到默认值', () => {
  assert.strictEqual(paginate(asReq({ pageSize: 'abc' })).pageSize, 20);
  assert.strictEqual(paginate(asReq({ pageSize: '0' })).pageSize, 20);
});

check('超大 pageSize 被截断到 200', () => {
  assert.strictEqual(paginate(asReq({ pageSize: '1000000' })).pageSize, 200);
});

check('pageSize 上限对自定义默认值同样生效', () => {
  assert.strictEqual(paginate(asReq({}), 1000).pageSize, 200);
  assert.strictEqual(paginate(asReq({}), 50).pageSize, 50);
});

check('pageId 非法回落 1、超大被截断', () => {
  assert.strictEqual(paginate(asReq({ pageId: '-3' })).pageId, 1);
  assert.strictEqual(paginate(asReq({ pageId: 'x' })).pageId, 1);
  assert.strictEqual(paginate(asReq({ pageId: '999999999' })).pageId, 1000000);
});

check('offset 与 pageId/pageSize 一致', () => {
  assert.strictEqual(paginate(asReq({ pageId: '3', pageSize: '30' })).offset, 60);
});

// 启动密钥：在子进程里屏蔽环境变量、伪造总不含密钥的 config，
// 观察模块是否抛错（fail-fast），而不是带着公开常量继续跑。
const runWithTempConfig = (sessionSecretValue, storageSecretValue, modulePath) => {
  const cfgPath = path.join(process.cwd(), 'config.json');
  const original = fs.readFileSync(cfgPath, 'utf8');
  try {
    const cfg = JSON.parse(original);
    if (sessionSecretValue === undefined) delete cfg.SESSION.secret;
    else cfg.SESSION.secret = sessionSecretValue;
    if (storageSecretValue === undefined) delete cfg.STORAGE;
    else cfg.STORAGE = { ...(cfg.STORAGE || {}), SIGN_SECRET: storageSecretValue };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    return execFileSync(process.execPath, ['-e', `require(${JSON.stringify(modulePath)})`], {
      cwd: process.cwd(),
      env: { ...process.env, NYWOJ_SESSION_SECRET: '', NYWOJ_STORAGE_SIGN_SECRET: '' },
      stdio: 'pipe',
    }).toString();
  } finally {
    fs.writeFileSync(cfgPath, original);
  }
};

const expectThrow = (name, fn, pattern) => {
  try {
    fn();
    ko(name, 'did not throw');
  } catch (e) {
    const text = String(e.stderr || e.message || e);
    if (text.includes(pattern)) ok(name);
    else ko(name, `unexpected error: ${text.split('\n').find((l) => l.includes('Error')) || text.slice(0, 120)}`);
  }
};

expectThrow('SESSION.secret 缺失 -> 启动失败', () => runWithTempConfig(undefined, 'x'.repeat(32), './sessionSecret'), 'SESSION.secret');
expectThrow('SESSION.secret 是占位符 -> 启动失败', () => runWithTempConfig('<replace-me>', 'x'.repeat(32), './sessionSecret'), 'SESSION.secret');
expectThrow('SESSION.secret 过短 -> 启动失败', () => runWithTempConfig('short', 'x'.repeat(32), './sessionSecret'), '太短');
expectThrow('STORAGE.SIGN_SECRET 缺失 -> 启动失败', () => runWithTempConfig('y'.repeat(32), undefined, './storage'), 'SIGN_SECRET');
expectThrow('STORAGE.SIGN_SECRET 过短 -> 启动失败', () => runWithTempConfig('y'.repeat(32), 'short', './storage'), '太短');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
