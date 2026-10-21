// /api/judge/receiveTask 的逐机鉴权回归（logic 层，需要 MySQL）。
//   node test/logic/receive_task_auth.test.js
//
// 该端点位于 app.js 的未登录白名单里，所以必须自己完成鉴权：
//   - 缺 key / 未知 key -> 拒绝
//   - judgeClient 表里存在且 enabled -> 接受
//   - 存在但 enabled=0 -> 拒绝
//   - allowedHosts 非空且来源不匹配 -> 拒绝
//   - config.JUDGE.CLIENT_KEY 作为部署级兜底仍然可用
//
// 通过临时改写 config.JUDGE（内存内）与 judgeClient 表驱动，不依赖真实评测机。
const path = require('path');
process.chdir(path.join(__dirname, '..', '..'));

const db = require('../../db');
const conf = require('../../config.json');
const judgeClients = require('../../api/judge/clientRegistry');
const core = require('../../api/judge/core');

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`  ok  ${n}`); };
const ko = (n, m) => { fail++; console.log(`  FAIL ${n} -- ${m}`); };

const callReceive = (body, ip = '127.0.0.1') => new Promise((resolve) => {
  // 用不存在的 sid 让鉴权通过后停在入队校验；handler() 会把 "submission not
  // found" 打到 stderr，这里临时静音，避免把预期噪音误读成失败。
  const savedError = console.error;
  console.error = () => {};
  const restore = () => { console.error = savedError; };
  const req = {
    body,
    ip,
    session: { ip },
    useragent: { browser: {}, os: {} },
  };
  const res = {
    statusCode: 0,
    status(code) { this.statusCode = code; return this; },
    send(payload) {
      restore();
      resolve({ code: this.statusCode, body: typeof payload === 'string' ? payload : JSON.stringify(payload || {}) });
      return this;
    },
    end(payload) { restore(); resolve({ code: this.statusCode, body: String(payload || '') }); return this; },
    headersSent: false,
  };
  core.receiveTask(req, res, () => {});
});

(async () => {
  const saved = { isserver: conf.JUDGE.ISSERVER, clientKey: conf.JUDGE.CLIENT_KEY };
  let created = null;
  try {
    conf.JUDGE.ISSERVER = false;
    conf.JUDGE.CLIENT_KEY = '';

    const missing = await callReceive({ sid: 1 });
    (missing.code === 403 && /Missing/.test(missing.body))
      ? ok('缺 clientKey 被拒') : ko('缺 clientKey 被拒', JSON.stringify(missing));

    const bogus = await callReceive({ sid: 1, clientKey: 'definitely-not-a-key' });
    (bogus.code === 403 && /Invalid/.test(bogus.body))
      ? ok('未知 clientKey 被拒') : ko('未知 clientKey 被拒', JSON.stringify(bogus));

    created = await judgeClients.createClient({ name: `rt-test-${Date.now()}`, endpoint: '' });

    // 合法 key 会走到入队校验；用不存在的 sid 触发 "submission not found"，
    // 说明鉴权已通过（而不是返回 Invalid key）。
    const accepted = await callReceive({ sid: 999999999, clientKey: created.clientKey });
    (!/Invalid judge client key/.test(accepted.body))
      ? ok('逐机 key 通过鉴权（进入入队流程）') : ko('逐机 key 通过鉴权', JSON.stringify(accepted));

    await judgeClients.updateClient(created.client.id, { enabled: false });
    const disabled = await callReceive({ sid: 999999999, clientKey: created.clientKey });
    (disabled.code === 403 && /disabled/.test(disabled.body))
      ? ok('禁用的评测机被拒') : ko('禁用的评测机被拒', JSON.stringify(disabled));

    await judgeClients.updateClient(created.client.id, { enabled: true, allowedHosts: ['10.9.9.9'] });
    const wrongHost = await callReceive({ sid: 999999999, clientKey: created.clientKey }, '127.0.0.2');
    (wrongHost.code === 403 && /host not allowed/.test(wrongHost.body))
      ? ok('allowedHosts 不匹配被拒') : ko('allowedHosts 不匹配被拒', JSON.stringify(wrongHost));
    const rightHost = await callReceive({ sid: 999999999, clientKey: created.clientKey }, '10.9.9.9');
    (!/host not allowed/.test(rightHost.body))
      ? ok('allowedHosts 匹配放行') : ko('allowedHosts 匹配放行', JSON.stringify(rightHost));

    // 删除逐机记录后，部署级兜底 key 仍应可用。
    await judgeClients.deleteClient(created.client.id);
    created = null;
    conf.JUDGE.CLIENT_KEY = 'legacy-deploy-key';
    const legacy = await callReceive({ sid: 999999999, clientKey: 'legacy-deploy-key' });
    (!/Invalid judge client key/.test(legacy.body))
      ? ok('部署级兜底 key 可用') : ko('部署级兜底 key 可用', JSON.stringify(legacy));

    const legacyWrong = await callReceive({ sid: 999999999, clientKey: 'legacy-deploy-key-x' });
    (legacyWrong.code === 403)
      ? ok('错误的兜底 key 被拒') : ko('错误的兜底 key 被拒', JSON.stringify(legacyWrong));
  } catch (e) {
    ko('执行异常', e && e.message ? e.message : String(e));
  } finally {
    conf.JUDGE.ISSERVER = saved.isserver;
    conf.JUDGE.CLIENT_KEY = saved.clientKey;
    if (created) await judgeClients.deleteClient(created.client.id).catch(() => {});
    console.log(`\n${pass} passed, ${fail} failed`);
    db.pool.end(() => process.exit(fail ? 1 : 0));
  }
})();
