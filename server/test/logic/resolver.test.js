// =============================================================================
// 滚榜数据回归（logic 层，只依赖 DB）。
// 核心断言：sealed（封榜刻榜单）+ pendingCells（待揭示单元格终局）能逐行推导出
// final（终刻榜）—— 前端状态机的计分完全来自这份数据，推导一致即滚榜正确。
// 剧情：封榜期内有翻盘（末位选手封榜期过两题反超）。
//
//   node test/logic/resolver.test.js
// =============================================================================
const path = require('path');
process.chdir(path.join(__dirname, '..', '..'));

const db = require('../../db');
const standings = require('../../api/contest/standings');
const contestApi = require('../../api/contest/contest');

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`  ok  ${n}`); };
const ko = (n, m) => { fail++; console.log(`  FAIL ${n} -- ${m}`); };
const assert = (c, n) => (c ? ok(n) : ko(n, 'assertion failed'));
const assertEq = (a, b, n) => (a === b ? ok(n) : ko(n, `expected ${b}, got ${a}`));

const BASE = 950000;
const seededCids = new Set();
const seededUids = new Set();

const mkUser = async (uid, name) => {
  await db.query(
    'INSERT INTO userInfo (uid, name, pwd, reg_time) VALUES (?,?,?,NOW()) ' +
    'ON DUPLICATE KEY UPDATE name=VALUES(name)',
    [uid, name, 'x']
  );
  seededUids.add(uid);
};

const mkContest = async (cid, format, lengthMin, config, startSecAgo, done = 1) => {
  const start = new Date(Date.now() - startSecAgo * 1000);
  await db.query(
    'INSERT INTO contest (cid,title,start,length,host,type,isPublic,done,format,config,phase) ' +
    'VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    [cid, `[resolver-regress] ${format}`, start, lengthMin, 1, 0, 1, done, format, JSON.stringify(config || {}), 0]
  );
  seededCids.add(cid);
  return start.getTime();
};

const addProblem = (cid, pid, idx, weight) =>
  db.query('INSERT INTO contestProblem (cid,pid,idx,weight) VALUES (?,?,?,?)', [cid, pid, idx, weight]);

const addPlayer = (cid, uid) =>
  db.query('INSERT INTO contestPlayer (cid,uid) VALUES (?,?)', [cid, uid]);

const addSub = (startMs, cid, uid, pid, result, score, atSec) =>
  db.query(
    'INSERT INTO submission (uid,pid,cid,code,submitTime,codeLength,judgeResult,score,time) ' +
    'VALUES (?,?,?,?,?,?,?,?,?)',
    [uid, pid, cid, '//x', new Date(startMs + atSec * 1000), 3, result, score, 10]
  );

const AC = 4, WA = 6;

const callApi = async (fn, req) => {
  const output = { statusCode: 200, body: undefined };
  const res = {
    headersSent: false,
    status(code) { output.statusCode = code; return this; },
    send(body) { output.body = body; this.headersSent = true; return this; },
    end(body) { output.body = body; this.headersSent = true; return this; },
  };
  await fn(req, res, () => {});
  return output;
};

const mockReq = (uid, permissions = []) => ({
  body: {},
  session: { uid },
  can: (key) => permissions.includes(key),
});

// 把 pendingCells 应用到 sealed 行上，用 ACM 规则重排 —— 与前端状态机同一套推导
const deriveFinal = (data) => {
  const rows = data.sealed.map((r) => ({
    key: r.key, solved: r.solved, penalty: r.penalty, submitted: r.submitted, uid: r.user.uid,
  }));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  for (const c of data.pendingCells) {
    const row = byKey.get(c.key);
    if (!row) continue;
    row.submitted = true;
    if (c.finalOutcome === 'ac') {
      row.solved += 1;
      row.penalty += c.addPenalty;
    }
  }
  rows.sort((a, b) => {
    if (a.solved !== b.solved) return b.solved - a.solved;
    if (a.penalty !== b.penalty) return a.penalty - b.penalty;
    if (a.submitted !== b.submitted) return b.submitted - a.submitted;
    return a.uid - b.uid;
  });
  return rows;
};

const run = async () => {
  const uA = BASE + 1, uB = BASE + 2, uC = BASE + 3, uD = BASE + 4;
  await mkUser(uA, 'rsvA');
  await mkUser(uB, 'rsvB');
  await mkUser(uC, 'rsvC');
  await mkUser(uD, 'rsvD');

  // ACM 180min，封榜最后 60min（起点 7200s）
  const cid = BASE + 10;
  const config = { scoreboard: { freeze: { enabled: true, offsetMinutes: 60 } } };
  const startMs = await mkContest(cid, 'acm', 180, config, 30 * 24 * 3600);
  const p1 = BASE + 101, p2 = BASE + 102, p3 = BASE + 103;
  await addProblem(cid, p1, 1, 100);
  await addProblem(cid, p2, 2, 100);
  await addProblem(cid, p3, 3, 100);
  await addPlayer(cid, uA);
  await addPlayer(cid, uB);
  await addPlayer(cid, uC);

  // 封榜前：A 两题（10min/30min），B 一题（20min，P2 一次 WA），C 零题（P1 一次 WA）
  await addSub(startMs, cid, uA, p1, AC, 100, 600);
  await addSub(startMs, cid, uA, p2, AC, 100, 1800);
  await addSub(startMs, cid, uB, p1, AC, 100, 1200);
  await addSub(startMs, cid, uB, p2, WA, 0, 2400);
  await addSub(startMs, cid, uC, p1, WA, 0, 3000);

  // 封榜期（>=7200s）：C 翻盘过三题；B 过 P2（带封榜前 1 次 WA 罚时）+ P3 两发 WA 失败；A 无动作
  await addSub(startMs, cid, uC, p1, AC, 100, 7500);
  await addSub(startMs, cid, uC, p2, AC, 100, 8400);
  await addSub(startMs, cid, uC, p3, AC, 100, 9600);
  await addSub(startMs, cid, uB, p2, AC, 100, 7800);
  await addSub(startMs, cid, uB, p3, WA, 0, 8000);
  await addSub(startMs, cid, uB, p3, WA, 0, 9000);

  standings.invalidateStandings(cid);
  const data = await standings.computeResolverData(cid);
  assert(data && !data.error, 'resolver 数据返回');
  assertEq(data.freezeStartSec, 7200, '封榜起点 7200s');

  // sealed：A(2题) > B(1题) > C(0题)，封榜期提交只显示掩码
  const sealedKeys = data.sealed.map((r) => r.key);
  assertEq(sealedKeys.join(','), `u${uA},u${uB},u${uC}`, 'sealed 名次 A>B>C');
  const sealedC = data.sealed.find((r) => r.key === `u${uC}`);
  assertEq(sealedC.solved, 0, 'sealed：C 仍 0 题');
  assert(sealedC.detail[2] && sealedC.detail[2].masked === 1, 'sealed：C P2 掩码 ?1');

  // pendingCells：C×3 + B×2（P2 ac、P3 fail）
  assertEq(data.pendingCells.length, 5, 'pendingCells 共 5 格');
  const cellOf = (key, idx) => data.pendingCells.find((c) => c.key === key && c.idx === idx);
  assertEq(cellOf(`u${uB}`, 2).finalOutcome, 'ac', 'B P2 终局 AC');
  assertEq(cellOf(`u${uB}`, 2).attemptsBefore, 1, 'B P2 封榜前 1 次错误');
  assertEq(cellOf(`u${uB}`, 2).addPenalty, 7800 + 1 * 1200, 'B P2 罚时增量 = 时刻 + 1×20min');
  assertEq(cellOf(`u${uB}`, 3).finalOutcome, 'fail', 'B P3 终局失败');
  assertEq(cellOf(`u${uB}`, 3).finalTries, 2, 'B P3 两次错误');
  assertEq(cellOf(`u${uC}`, 3).finalOutcome, 'ac', 'C P3 终局 AC');

  // 核心不变量：sealed + pendingCells 推导 === final
  const derived = deriveFinal(data);
  const finalKeys = data.final.map((r) => r.key);
  assertEq(derived.map((r) => r.key).join(','), finalKeys.join(','), '推导名次与终榜一致');
  for (const d of derived) {
    const f = data.final.find((r) => r.key === d.key);
    assertEq(d.solved, f.solved, `${d.key} 推导过题数一致`);
    assertEq(d.penalty, f.penalty, `${d.key} 推导罚时一致`);
  }
  // 剧情校验：C 翻盘夺冠（3 题）
  assertEq(finalKeys[0], `u${uC}`, '终榜：C 翻盘第一');

  // 非 acm / 未开封榜的明确错误
  const cid2 = BASE + 20;
  await mkContest(cid2, 'oi', 60, {}, 30 * 24 * 3600);
  const err1 = await standings.computeResolverData(cid2);
  assert(err1 && /ACM/.test(err1.error || ''), '非 ACM 明确报错');
  const cid3 = BASE + 30;
  // ACM 预设默认开封榜，需显式关闭
  await mkContest(cid3, 'acm', 60, { scoreboard: { freeze: { enabled: false } } }, 30 * 24 * 3600);
  const err2 = await standings.computeResolverData(cid3);
  assert(err2 && /封榜/.test(err2.error || ''), '未开封榜明确报错');

  // 只有封榜期失败提交时，submitted 仍会参与最终排序。
  // 初榜 A(uid 更小) > D；D 封榜期 WA 后终榜应因“有提交”反超 A。
  const cid4 = BASE + 40;
  const start4 = await mkContest(
    cid4, 'acm', 60,
    { scoreboard: { freeze: { enabled: true, offsetMinutes: 20 } } },
    30 * 24 * 3600
  );
  const p4 = BASE + 104;
  await addProblem(cid4, p4, 1, 100);
  await addPlayer(cid4, uA);
  await addPlayer(cid4, uD);
  await addSub(start4, cid4, uD, p4, WA, 0, 3000);
  standings.invalidateStandings(cid4);
  const failOnly = await standings.computeResolverData(cid4);
  assertEq(failOnly.sealed.map((r) => r.key).join(','), `u${uA},u${uD}`, '仅封榜失败：初榜按 uid');
  assertEq(failOnly.final.map((r) => r.key).join(','), `u${uD},u${uA}`, '仅封榜失败：终榜按 submitted 反超');
  assertEq(failOnly.pendingCells[0].finalOutcome, 'fail', '仅封榜失败：pending 结局为 fail');
  assertEq(deriveFinal(failOnly).map((r) => r.key).join(','), `u${uD},u${uA}`, '仅封榜失败：推导排序一致');

  // 端点权限与赛事状态：非管理员 403，未结束比赛即使是主办者也 403。
  const deniedReq = mockReq(uA);
  deniedReq.body.cid = cid4;
  const denied = await callApi(contestApi.getResolverData, deniedReq);
  assertEq(denied.statusCode, 403, '端点：非管理员 403');

  const cid5 = BASE + 50;
  await mkContest(
    cid5, 'acm', 60,
    { scoreboard: { freeze: { enabled: true, offsetMinutes: 20 } } },
    30 * 24 * 3600,
    0
  );
  const unfinishedReq = mockReq(1, ['contest.manage.self']);
  unfinishedReq.body.cid = cid5;
  const unfinished = await callApi(contestApi.getResolverData, unfinishedReq);
  assertEq(unfinished.statusCode, 403, '端点：比赛未结束 403');
  assert(unfinished.body && /结束后/.test(unfinished.body.message || ''), '端点：未结束错误文案明确');
};

const cleanup = async () => {
  const cids = [...seededCids];
  const uids = [...seededUids];
  if (cids.length) {
    await db.query('DELETE FROM submission WHERE cid IN (?)', [cids]).catch(() => {});
    await db.query('DELETE FROM contestProblem WHERE cid IN (?)', [cids]).catch(() => {});
    await db.query('DELETE FROM contestPlayer WHERE cid IN (?)', [cids]).catch(() => {});
    await db.query('DELETE FROM contest WHERE cid IN (?)', [cids]).catch(() => {});
  }
  if (uids.length) await db.query('DELETE FROM userInfo WHERE uid IN (?)', [uids]).catch(() => {});
};

(async () => {
  try {
    await run();
  } catch (e) {
    ko('unexpected exception', e && e.stack || String(e));
  } finally {
    await cleanup();
    console.log(`\n${pass} passed, ${fail} failed`);
    db.pool.end(() => process.exit(fail ? 1 : 0));
  }
})();
