// 个人题库 + 入库审核 回归（logic 层）。
//   node test/logic/personal_problem.test.js
//
// 覆盖：默认权限 / 可见性隔离（含出题人全局 view.any 不得穿透）/ 禁止直接公开 /
//       申请门槛与唯一待审 / 撤回 / 驳回 / 原地转正与作者留权 / 统计隔离。
const path = require('path');
process.chdir(path.join(__dirname, '..', '..'));
const fs = require('fs');
const db = require('../../db');
const policy = require('../../auth/policy');
const core = require('../../api/problem/core');
const personal = require('../../api/problem/personal');
const { PROBLEM_SCOPE, PROMOTION_STATUS } = require('../../api/problem/scope');

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`  ok  ${n}`); };
const ko = (n, m) => { fail++; console.log(`  FAIL ${n} -- ${m}`); };
const assert = (c, n) => (c ? ok(n) : ko(n, 'assertion failed'));
const assertEq = (a, b, n) => (a === b ? ok(n) : ko(n, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`));
const test = async (name, fn) => { try { await fn(); } catch (e) { ko(name, (e && e.stack) || String(e)); } };

// ----- fakes -----
const makeReq = (uid, perms, body = {}) => ({
  body,
  session: { uid, ip: '127.0.0.1' },
  useragent: { browser: { name: 'test', version: '0' }, os: { name: 'test', version: '0' } },
  can: (key, scope) => policy.can(perms, key, scope),
  canScoped: (key, scope) => policy.canScoped(perms, key, scope),
  perms,
});
const fakeRes = () => {
  const r = {
    statusCode: 200, payload: null,
    status(s) { r.statusCode = s; return r; },
    send(p) { r.payload = p; return r; },
    end(p) { r.payload = p == null ? null : p; return r; },
  };
  return r;
};
const runHandler = async (handler, req) => {
  const fns = Array.isArray(handler) ? handler : [handler];
  const res = fakeRes();
  for (const fn of fns) {
    let nextCalled = false;
    await new Promise((resolve) => {
      const next = () => { nextCalled = true; resolve(); };
      const ret = fn(req, res, next);
      if (ret && typeof ret.then === 'function') ret.then(() => { if (!nextCalled) resolve(); });
      else if (!nextCalled) resolve();
    });
    if (res.statusCode >= 400 || res.payload != null) break;
  }
  return res;
};
const reqFor = async (uid, body = {}) => {
  policy.invalidate(uid);
  return makeReq(uid, await policy.loadEffectivePermissions(uid), body);
};

// ----- sandbox -----
const createdUids = [];
const createdPids = [];
const mkUser = async (roleKeys = []) => {
  const r = await db.query(
    'INSERT INTO userInfo(name, pwd, reg_time, inUse) VALUES (?,?,NOW(),1)',
    ['_pp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8), 'x']
  );
  createdUids.push(r.insertId);
  if (roleKeys.length) {
    const rows = await db.query('SELECT id FROM roles WHERE `key` IN (?)', [roleKeys]);
    for (const row of rows) {
      await db.query('INSERT IGNORE INTO user_roles(uid, role_id) VALUES (?,?)', [r.insertId, row.id]);
    }
  }
  return r.insertId;
};

// 让题目通过 collectPromotionBlockers：写标题/描述 + 造一份最小 config.json。
const makeReadyForPromotion = async (pid) => {
  await db.query('UPDATE problem SET title=?, description=? WHERE pid=?', ['测试题', '测试描述', pid]);
  const dir = path.join(__dirname, '..', '..', 'data', String(pid));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ cases: [{ index: 1, input: '1.in', output: '1.out' }] }));
  return dir;
};

const run = async () => {
  await personal.ensurePromotionSchema();

  const author = await mkUser([]);              // 纯普通用户
  const stranger = await mkUser([]);            // 无关用户
  const setter = await mkUser(['problem_setter']); // 全局 problem.view.any
  const admin = await mkUser(['moderator']);    // 全局 problem.manage.any + 审核权

  let pid = 0;

  await test('普通用户默认持有 problem.personal，且不含主题库出题权', async () => {
    const p = await policy.loadEffectivePermissions(author);
    assert(policy.can(p, 'problem.personal'), '默认有个人题库权限');
    assert(!policy.can(p, 'problem.create'), '默认没有主题库出题权');
  });

  await test('普通用户可以创建个人题目', async () => {
    const res = await runHandler(personal.createPersonalProblem, await reqFor(author));
    assert(res.payload && res.payload.pid > 0, '创建返回 pid');
    pid = res.payload.pid;
    createdPids.push(pid);
    const row = await db.one('SELECT scope, isPublic, publisher FROM problem WHERE pid=?', [pid]);
    assertEq(Number(row.scope), PROBLEM_SCOPE.PERSONAL, 'scope = PERSONAL');
    assertEq(Number(row.isPublic), 0, '个人题目默认不公开');
    assertEq(Number(row.publisher), author, 'publisher = 作者');
  });

  await test('作者对自己的个人题目有完整管理权', async () => {
    const auth = await core.problemAuth(await reqFor(author), pid);
    assert(auth.view && auth.manage && auth.personal, 'view + manage + personal');
  });

  await test('无关用户看不到个人题目', async () => {
    const auth = await core.problemAuth(await reqFor(stranger), pid);
    assert(!auth.view && !auth.manage, '既不能看也不能管');
  });

  await test('出题人的全局 problem.view.any 不穿透个人题库', async () => {
    const req = await reqFor(setter);
    assert(req.can('problem.view.any'), '前提：出题人确实持有全局 view.any');
    const auth = await core.problemAuth(req, pid);
    assert(!auth.view, '仍然看不到别人的个人题目');
  });

  await test('管理员（全局 problem.manage.any）可以查看个人题目（审核需要）', async () => {
    const auth = await core.problemAuth(await reqFor(admin), pid);
    assert(auth.view && auth.manage, '管理员可看可管');
  });

  await test('单题协作者（scoped view.any）可以查看', async () => {
    const perm = await db.one("SELECT id FROM permissions WHERE `key`='problem.view.any'");
    await db.query(
      "INSERT INTO user_permissions(uid, permission_id, effect, resource_type, resource_id) VALUES (?,?,'allow','problem',?)",
      [stranger, perm.id, pid]
    );
    const auth = await core.problemAuth(await reqFor(stranger), pid);
    assert(auth.view, '受邀协作者可看');
    assert(!auth.manage, '只读协作者不能管');
    await db.query('DELETE FROM user_permissions WHERE uid=? AND resource_id=?', [stranger, pid]);
    policy.invalidate(stranger);
  });

  await test('个人题目不能被直接设为公开', async () => {
    const res = await runHandler(core.setProblemPublic, await reqFor(author, { pid, isPublic: true }));
    assertEq(res.payload && res.payload.error, 'PERSONAL_PROBLEM', '返回 PERSONAL_PROBLEM');
    const row = await db.one('SELECT isPublic FROM problem WHERE pid=?', [pid]);
    assertEq(Number(row.isPublic), 0, '仍然不公开');
  });

  await test('个人题目不出现在主题库列表里', async () => {
    const res = await runHandler(core.getProblemList, await reqFor(author, { pageId: 1, pageSize: 100 }));
    const hit = (res.payload.data || []).some((r) => r.pid === pid);
    assert(!hit, '主题库列表不含个人题目');
  });

  await test('个人题库列表能看到自己的题', async () => {
    const res = await runHandler(personal.getPersonalProblemList, await reqFor(author, { pageId: 1, pageSize: 100 }));
    const hit = (res.payload.data || []).find((r) => r.pid === pid);
    assert(!!hit, '个人题库列表包含该题');
    assert(hit && hit.isOwner, '标记为本人所有');
  });

  await test('数据没准备好时申请被拦下', async () => {
    const res = await runHandler(personal.submitPromotion, await reqFor(author, { pid }));
    assert(res.payload && /尚未准备好/.test(res.payload.message || ''), `应提示未准备好，实际：${res.payload && res.payload.message}`);
  });

  let promotionId = 0;
  await test('准备完整后可以提交入库申请', async () => {
    await makeReadyForPromotion(pid);
    const res = await runHandler(personal.submitPromotion, await reqFor(author, { pid, note: '想进主库' }));
    assert(res.payload && res.payload.promotionId > 0, '返回申请单号');
    promotionId = res.payload.promotionId;
  });

  await test('同一题不能有两条待审申请', async () => {
    const res = await runHandler(personal.submitPromotion, await reqFor(author, { pid }));
    assert(res.payload && /已有待审核/.test(res.payload.message || ''), '第二次申请被拒');
  });

  await test('非作者不能替别人申请', async () => {
    const res = await runHandler(personal.submitPromotion, await reqFor(admin, { pid }));
    assert(res.payload && /作者/.test(res.payload.message || ''), '管理员也不能代提');
  });

  await test('无审核权的人不能审核', async () => {
    const res = await runHandler(personal.reviewPromotion, await reqFor(setter, { promotionId, action: 'approve' }));
    assertEq(res.statusCode, 403, '403');
  });

  await test('驳回必须写理由', async () => {
    const res = await runHandler(personal.reviewPromotion, await reqFor(admin, { promotionId, action: 'reject' }));
    assert(res.payload && /理由/.test(res.payload.message || ''), '空理由被拒');
  });

  await test('作者可以撤回待审申请', async () => {
    const res = await runHandler(personal.cancelPromotion, await reqFor(author, { pid }));
    assert(res.payload && res.payload.promotionId === promotionId, '撤回成功');
    const row = await db.one('SELECT status, pendingFlag FROM problemPromotion WHERE id=?', [promotionId]);
    assertEq(row.status, PROMOTION_STATUS.CANCELLED, '状态 = cancelled');
    assertEq(row.pendingFlag, null, 'pendingFlag 释放');
  });

  await test('撤回后可以重新申请', async () => {
    const res = await runHandler(personal.submitPromotion, await reqFor(author, { pid }));
    assert(res.payload && res.payload.promotionId > promotionId, '拿到新申请单');
    promotionId = res.payload.promotionId;
  });

  await test('审核通过 = 原地转正', async () => {
    const res = await runHandler(personal.reviewPromotion, await reqFor(admin, { promotionId, action: 'approve' }));
    assertEq(res.payload && res.payload.status, PROMOTION_STATUS.APPROVED, '返回 approved');
    const row = await db.one('SELECT pid, scope, isPublic, publisher FROM problem WHERE pid=?', [pid]);
    assertEq(Number(row.pid), pid, 'pid 不变');
    assertEq(Number(row.scope), PROBLEM_SCOPE.MAIN, 'scope 转为 MAIN');
    assertEq(Number(row.isPublic), 1, '默认顺带公开');
    assertEq(Number(row.publisher), author, '作者署名不变');
  });

  await test('转正后作者仍能管理这道题', async () => {
    const req = await reqFor(author);
    assert(!req.can('problem.manage.self'), '前提：作者并没有主题库的 manage.self');
    const auth = await core.problemAuth(req, pid);
    assert(auth.manage, '靠单题 manage.any 保住管理权');
    assert(!auth.personal, '已不再是个人题目');
  });

  await test('已转正的题不能再次申请', async () => {
    const res = await runHandler(personal.submitPromotion, await reqFor(author, { pid }));
    assert(res.payload && /已在主题库/.test(res.payload.message || ''), '拒绝重复入库');
  });

  await test('转正后出现在主题库列表', async () => {
    const res = await runHandler(core.getProblemList, await reqFor(stranger, { pageId: 1, pageSize: 200 }));
    assert((res.payload.data || []).some((r) => r.pid === pid), '主题库列表含该题');
  });

  await test('个人题目的 AC 不计入公共统计，转正后计入', async () => {
    const p2 = (await runHandler(personal.createPersonalProblem, await reqFor(author))).payload.pid;
    createdPids.push(p2);
    await db.query(
      'INSERT INTO submission(pid,uid,code,codelength,submitTime,lang,isPublic,judgeResult,cid) VALUES (?,?,?,?,NOW(),1,0,4,0)',
      [p2, author, 'x'.repeat(20), 20]
    );
    const { MAIN_SCOPE_SUBMISSION_FILTER } = require('../../api/problem/scope');
    const before = await db.one(
      `SELECT (SELECT COUNT(DISTINCT s.pid) FROM submission s WHERE s.uid=? AND s.judgeResult=4${MAIN_SCOPE_SUBMISSION_FILTER}) AS c`,
      [author]
    );
    await db.query('UPDATE problem SET scope=? WHERE pid=?', [PROBLEM_SCOPE.MAIN, p2]);
    const after = await db.one(
      `SELECT (SELECT COUNT(DISTINCT s.pid) FROM submission s WHERE s.uid=? AND s.judgeResult=4${MAIN_SCOPE_SUBMISSION_FILTER}) AS c`,
      [author]
    );
    assertEq(Number(after.c) - Number(before.c), 1, '转正后该题才计入 AC 数');
  });
};

const cleanup = async () => {
  for (const pid of createdPids) {
    await db.query('DELETE FROM problemPromotion WHERE pid=?', [pid]).catch(() => {});
    await db.query('DELETE FROM submission WHERE pid=?', [pid]).catch(() => {});
    await db.query('DELETE FROM problemSample WHERE pid=?', [pid]).catch(() => {});
    await db.query('DELETE FROM problem WHERE pid=?', [pid]).catch(() => {});
    fs.rmSync(path.join(__dirname, '..', '..', 'data', String(pid)), { recursive: true, force: true });
  }
  if (createdUids.length) {
    await db.query('DELETE FROM user_permissions WHERE uid IN (?)', [createdUids]).catch(() => {});
    await db.query('DELETE FROM user_roles WHERE uid IN (?)', [createdUids]).catch(() => {});
    await db.query('DELETE FROM notification WHERE uid IN (?)', [createdUids]).catch(() => {});
    await db.query('DELETE FROM userInfo WHERE uid IN (?)', [createdUids]).catch(() => {});
  }
};

(async () => {
  try { await run(); } catch (e) { ko('unexpected exception', (e && e.stack) || String(e)); }
  finally {
    await cleanup().catch(() => {});
    console.log(`\n${pass} passed, ${fail} failed`);
    db.pool.end(() => process.exit(fail ? 1 : 0));
  }
})();
