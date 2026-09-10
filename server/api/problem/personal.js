// 个人题库（personal problem library）与入库审核。
//
// 设计要点见 api/problem/scope.js：个人题目就是 problem.scope=PERSONAL 的普通
// 题目，共用同一张表、同一套数据目录和评测流程。因此「审核通过」只是把 scope
// 改回 MAIN，pid / 测试数据 / 题解 / 历史提交一个都不动，不存在两份分叉的题。
//
// 权限：
//   problem.personal          人人默认持有，管自己的个人题目（见 problemAuth）
//   problem.promotion.review  审核入库申请（管理员角色自带）
const db = require('../../db');
const { handler, fail, ok, paginate, buildWhere } = require('../../db/util');
const { getFile } = require('../../file');
const { recordEvent } = require('../../static');
const policy = require('../../auth/policy');
const notification = require('../content/notification');
const { problemAuth, insertProblemRow } = require('./core');
const { PROBLEM_SCOPE, isPersonalScope, PROMOTION_STATUS, PROMOTION_STATUS_LABEL } = require('./scope');

const DEFAULT_TITLE = '请输入题目标题';
const DEFAULT_DESCRIPTION = '请输入题目描述';
const MAX_NOTE_LEN = 1000;
// 一条申请最多通知这么多审核人，见 submitPromotion。
const REVIEWER_NOTIFY_LIMIT = 50;

// 运行时建表（notification.js / groupSchema.js 同款），没跑迁移也能用。
// pendingFlag 只在 pending 时等于 pid，UNIQUE 于是天然保证「每题至多一条待审」，
// 不依赖应用层先查后插（并发下会漏）。
let promotionSchemaReady = null;
const ensurePromotionSchema = () => {
  if (!promotionSchemaReady) {
    promotionSchemaReady = db.query(`
      CREATE TABLE IF NOT EXISTS problemPromotion (
        id          INT AUTO_INCREMENT PRIMARY KEY,
        pid         INT NOT NULL,
        uid         INT NOT NULL,
        status      VARCHAR(16) NOT NULL DEFAULT 'pending',
        pendingFlag INT NULL,
        note        TEXT NULL,
        reviewer    INT NULL,
        reviewNote  TEXT NULL,
        createTime  DATETIME NOT NULL,
        updateTime  DATETIME NOT NULL,
        UNIQUE KEY uq_pending (pendingFlag),
        KEY idx_pid (pid, id),
        KEY idx_uid (uid, id),
        KEY idx_status (status, id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
    `).catch((e) => { promotionSchemaReady = null; throw e; });
  }
  return promotionSchemaReady;
};
exports.ensurePromotionSchema = ensurePromotionSchema;

const uidOf = (req) => (req.session && req.session.uid) || 0;
const normalizePid = (value) => {
  const pid = Number(value);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
};
const trimNote = (value) => {
  const text = String(value == null ? '' : value).trim();
  return text ? text.slice(0, MAX_NOTE_LEN) : null;
};
const canReview = (req) => !!(req.can && req.can('problem.promotion.review'));

const decorateStatus = (row) => ({ ...row, statusLabel: PROMOTION_STATUS_LABEL[row.status] || row.status });

// 申请入库前的最低完整性门槛。挡掉「建完题直接点申请」这种明显浪费审核人时间的
// 单子，真正的质量判断仍然由审核人做。
const collectPromotionBlockers = async (problem) => {
  const blockers = [];
  if (!problem.title || problem.title.trim() === DEFAULT_TITLE) blockers.push('题目标题还是默认值');
  if (!problem.description || problem.description.trim() === DEFAULT_DESCRIPTION) blockers.push('题目描述还是默认值');
  let caseCount = 0;
  try {
    const raw = await getFile(`./data/${problem.pid}/config.json`);
    if (raw) caseCount = (JSON.parse(raw).cases || []).length;
  } catch (_) {
    caseCount = 0;
  }
  if (!caseCount) blockers.push('尚未上传任何测试数据');
  return blockers;
};

// ---- 个人题库 ----

exports.createPersonalProblem = handler(async (req, res) => {
  const uid = uidOf(req);
  if (!uid) return fail(res, '请先登录');
  if (!req.can('problem.personal')) return res.status(403).end('403 Forbidden');
  const pid = await insertProblemRow(uid, PROBLEM_SCOPE.PERSONAL);
  if (!pid) return fail(res, 'error');
  recordEvent(req, 'problem.personal.create', { pid });
  return ok(res, { pid });
});

// 我的个人题库：自己创建的 + 被单题邀请为协作者的个人题目。
// 全局 problem.view.any / manage.any 在这里被有意忽略（管理员不该在自己的
// 个人题库页看到全站草稿）；管理员要看别人的草稿走审核队列。
exports.getPersonalProblemList = handler(async (req, res) => {
  await ensurePromotionSchema();
  const uid = uidOf(req);
  if (!uid) return fail(res, '请先登录');
  const { offset, limit } = paginate(req);
  const filter = req.body.filter || {};

  const scopedPids = new Set();
  if (req.perms && req.perms.scoped) {
    for (const key of ['problem.manage.any', 'problem.view.any']) {
      const bucket = req.perms.scoped.get(key);
      if (!bucket) continue;
      for (const tag of bucket) {
        const m = /^problem:(\d+)$/.exec(tag);
        if (m) scopedPids.add(Number(m[1]));
      }
    }
  }
  const ownParts = ['publisher=?'];
  const ownParams = [uid];
  if (scopedPids.size) {
    const ids = [...scopedPids];
    ownParts.push(`pid IN (${ids.map(() => '?').join(',')})`);
    ownParams.push(...ids);
  }

  const cond = [
    [`scope=${PROBLEM_SCOPE.PERSONAL}`],
    [`(${ownParts.join(' OR ')})`, ...ownParams],
    filter.name ? ['(title LIKE ? OR description LIKE ?)', `%${filter.name}%`, `%${filter.name}%`] : null,
    ['level=?', filter.level],
  ];
  const { where, params } = buildWhere(cond);

  const list = await db.query(
    'SELECT pid,title,acCnt,submitCnt,time,level,tags,publisher AS publisherUid FROM problem' +
      `${where} ORDER BY pid DESC LIMIT ?,?`,
    [...params, offset, limit]
  );
  const cnt = await db.one(`SELECT COUNT(*) AS total FROM problem${where}`, params);

  // 每题贴上最近一次申请的状态，列表上直接能看出「待审 / 已驳回」。
  const pids = list.map((r) => r.pid);
  const latest = new Map();
  if (pids.length) {
    const rows = await db.query(
      `SELECT pp.pid, pp.id, pp.status, pp.reviewNote, pp.updateTime
         FROM problemPromotion pp
         JOIN (SELECT pid, MAX(id) AS id FROM problemPromotion WHERE pid IN (?) GROUP BY pid) last
           ON last.id = pp.id`,
      [pids]
    );
    for (const row of rows) latest.set(row.pid, decorateStatus(row));
  }
  for (const r of list) {
    r.tags = (() => { try { return JSON.parse(r.tags) || []; } catch (_) { return []; } })();
    r.isOwner = Number(r.publisherUid) === uid;
    r.promotion = latest.get(r.pid) || null;
  }
  return ok(res, { total: cnt.total, data: list });
});

// ---- 入库申请 ----

exports.submitPromotion = handler(async (req, res) => {
  await ensurePromotionSchema();
  const uid = uidOf(req);
  const pid = normalizePid(req.body.pid);
  if (!uid) return fail(res, '请先登录');
  if (!pid) return fail(res, '题目不存在');

  const problem = await db.one('SELECT pid,title,description,publisher,scope FROM problem WHERE pid=?', [pid]);
  if (!problem) return fail(res, '题目不存在');
  if (!isPersonalScope(problem.scope)) return fail(res, '该题目已在主题库中');
  // 只有作者本人能申请把自己的题送进主库 —— 协作者即使有 manage 也不行，
  // 入库后署名和后续维护责任都落在作者身上。
  if (Number(problem.publisher) !== uid) return fail(res, '只有题目作者可以提交入库申请');

  const blockers = await collectPromotionBlockers(problem);
  if (blockers.length) return fail(res, `题目尚未准备好：${blockers.join('；')}`);

  const now = new Date();
  const note = trimNote(req.body.note);
  try {
    const r = await db.query(
      'INSERT INTO problemPromotion(pid,uid,status,pendingFlag,note,createTime,updateTime) VALUES (?,?,?,?,?,?,?)',
      [pid, uid, PROMOTION_STATUS.PENDING, pid, note, now, now]
    );
    recordEvent(req, 'problem.promotion.submit', { pid, promotionId: r.insertId });
    // 通知审核人。持有 problem.promotion.review 的用户 = 角色授予 ∪ 单点授予。
    // 封顶 REVIEWER_NOTIFY_LIMIT：一次申请不该往通知表灌几千行。漏掉的人不会
    // 错过什么 —— 审核队列页（listPromotions）永远是完整的，通知只是提醒。
    const reviewers = await db.column(
      `SELECT uid FROM (
         SELECT DISTINCT ur.uid AS uid FROM user_roles ur
           JOIN role_permissions rp ON rp.role_id = ur.role_id
           JOIN permissions p ON p.id = rp.permission_id
          WHERE p.\`key\`='problem.promotion.review'
          UNION
         SELECT DISTINCT up.uid AS uid FROM user_permissions up
           JOIN permissions p ON p.id = up.permission_id
          WHERE p.\`key\`='problem.promotion.review' AND up.effect='allow'
       ) reviewers ORDER BY uid LIMIT ${REVIEWER_NOTIFY_LIMIT}`,
      [],
      'uid'
    ).catch(() => []);
    await notification.push(reviewers, {
      type: 'problem_promotion',
      refType: 'problem',
      refId: pid,
      dedupeKey: `promotion_submit:${r.insertId}`,
      title: '有新的个人题目入库申请',
      content: `${problem.title} (P${pid}) 申请转入主题库`,
      link: '/problem/promotions',
      excludeUid: uid,
    });
    return ok(res, { promotionId: r.insertId });
  } catch (e) {
    // UNIQUE(pendingFlag) 命中 = 已有待审申请。
    if (e && (e.code === 'ER_DUP_ENTRY' || e.errno === 1062)) return fail(res, '该题已有待审核的入库申请');
    throw e;
  }
});

exports.cancelPromotion = handler(async (req, res) => {
  await ensurePromotionSchema();
  const uid = uidOf(req);
  const pid = normalizePid(req.body.pid);
  if (!uid) return fail(res, '请先登录');
  if (!pid) return fail(res, '题目不存在');

  const row = await db.one(
    'SELECT id,uid FROM problemPromotion WHERE pid=? AND status=? ORDER BY id DESC LIMIT 1',
    [pid, PROMOTION_STATUS.PENDING]
  );
  if (!row) return fail(res, '没有待审核的申请');
  if (Number(row.uid) !== uid) return fail(res, '只有申请人可以撤回');

  const r = await db.query(
    'UPDATE problemPromotion SET status=?, pendingFlag=NULL, updateTime=? WHERE id=? AND status=?',
    [PROMOTION_STATUS.CANCELLED, new Date(), row.id, PROMOTION_STATUS.PENDING]
  );
  if (!r.affectedRows) return fail(res, '申请状态已变更，请刷新');
  recordEvent(req, 'problem.promotion.cancel', { pid, promotionId: row.id });
  return ok(res, { promotionId: row.id });
});

// 单题的申请历史 + 当前是否可申请，题目页/编辑页用。
exports.getPromotionStatus = handler(async (req, res) => {
  await ensurePromotionSchema();
  const pid = normalizePid(req.body.pid);
  if (!pid) return fail(res, '题目不存在');
  const auth = await problemAuth(req, pid);
  if (!auth.view) return res.status(403).end('403 Forbidden');

  const problem = await db.one('SELECT pid,title,description,publisher,scope FROM problem WHERE pid=?', [pid]);
  if (!problem) return fail(res, '题目不存在');
  const history = (await db.query(
    `SELECT pp.id,pp.status,pp.note,pp.reviewNote,pp.createTime,pp.updateTime,pp.reviewer,u.name AS reviewerName
       FROM problemPromotion pp LEFT JOIN userInfo u ON u.uid=pp.reviewer
      WHERE pp.pid=? ORDER BY pp.id DESC LIMIT 20`,
    [pid]
  )).map(decorateStatus);

  const personal = isPersonalScope(problem.scope);
  const isAuthor = Number(problem.publisher) === uidOf(req);
  const pending = history.find((h) => h.status === PROMOTION_STATUS.PENDING) || null;
  // blockers 只对能申请的人算（要读数据目录），旁观者不需要。
  const blockers = personal && isAuthor && !pending ? await collectPromotionBlockers(problem) : [];
  return ok(res, {
    personal,
    isAuthor,
    canReview: canReview(req),
    pending,
    blockers,
    canSubmit: personal && isAuthor && !pending && !blockers.length,
    history,
  });
});

// 申请列表。有审核权 → 看全站（默认只看待审）；没有 → 只看自己提交的。
exports.listPromotions = handler(async (req, res) => {
  await ensurePromotionSchema();
  const uid = uidOf(req);
  if (!uid) return fail(res, '请先登录');
  const { offset, limit } = paginate(req);
  const filter = req.body.filter || {};
  const reviewer = canReview(req);
  const status = Object.values(PROMOTION_STATUS).includes(filter.status) ? filter.status : null;

  const cond = [
    reviewer ? null : ['pp.uid=?', uid],
    ['pp.status=?', status],
    filter.name ? ['p.title LIKE ?', `%${filter.name}%`] : null,
  ];
  const { where, params } = buildWhere(cond);

  const list = (await db.query(
    `SELECT pp.id,pp.pid,pp.uid,pp.status,pp.note,pp.reviewNote,pp.createTime,pp.updateTime,
            p.title,p.scope,p.level,u.name AS applicant,r.name AS reviewerName
       FROM problemPromotion pp
       JOIN problem p ON p.pid=pp.pid
       JOIN userInfo u ON u.uid=pp.uid
       LEFT JOIN userInfo r ON r.uid=pp.reviewer
       ${where} ORDER BY (pp.status='pending') DESC, pp.id DESC LIMIT ?,?`,
    [...params, offset, limit]
  )).map(decorateStatus);
  const cnt = await db.one(
    `SELECT COUNT(*) AS total FROM problemPromotion pp JOIN problem p ON p.pid=pp.pid
       JOIN userInfo u ON u.uid=pp.uid ${where}`,
    params
  );
  return ok(res, { total: cnt.total, data: list, canReview: reviewer });
});

// 审核。approve = 原地转正（scope PERSONAL→MAIN），reject = 打回并附理由。
exports.reviewPromotion = handler(async (req, res) => {
  await ensurePromotionSchema();
  const uid = uidOf(req);
  if (!canReview(req)) return res.status(403).end('403 Forbidden');
  const id = Number(req.body.promotionId);
  const action = String(req.body.action || '');
  if (!Number.isSafeInteger(id) || id <= 0) return fail(res, '申请不存在');
  if (action !== 'approve' && action !== 'reject') return fail(res, 'action 只能是 approve 或 reject');

  const row = await db.one(
    'SELECT pp.id,pp.pid,pp.uid,pp.status,p.title,p.scope FROM problemPromotion pp JOIN problem p ON p.pid=pp.pid WHERE pp.id=?',
    [id]
  );
  if (!row) return fail(res, '申请不存在');
  if (row.status !== PROMOTION_STATUS.PENDING) return fail(res, '该申请已处理');

  const reviewNote = trimNote(req.body.reviewNote);
  if (action === 'reject' && !reviewNote) return fail(res, '驳回需要填写理由');
  // 通过时是否顺带公开。默认公开：审核通过就是「这题可以给大家做了」。
  const publish = action === 'approve' && req.body.publish !== false;
  const now = new Date();

  if (action === 'reject') {
    const r = await db.query(
      'UPDATE problemPromotion SET status=?, pendingFlag=NULL, reviewer=?, reviewNote=?, updateTime=? WHERE id=? AND status=?',
      [PROMOTION_STATUS.REJECTED, uid, reviewNote, now, id, PROMOTION_STATUS.PENDING]
    );
    if (!r.affectedRows) return fail(res, '申请状态已变更，请刷新');
    recordEvent(req, 'problem.promotion.reject', { pid: row.pid, promotionId: id });
    await notification.push(row.uid, {
      type: 'problem_promotion',
      refType: 'problem',
      refId: row.pid,
      dedupeKey: `promotion_result:${id}`,
      title: '入库申请被驳回',
      content: `${row.title} (P${row.pid})：${reviewNote}`,
      link: `/problem/${row.pid}`,
      excludeUid: uid,
    });
    return ok(res, { promotionId: id, status: PROMOTION_STATUS.REJECTED });
  }

  if (!isPersonalScope(row.scope)) return fail(res, '该题目已在主题库中');

  // 通过 = 原地转正。作者原本靠 problem.personal 管理这道题，转正后它不再是
  // 个人题目，那条路径就断了；这里补一条单题 problem.manage.any，让作者继续
  // 维护自己的题（管理员随时可在协作者面板撤销）。
  const permRow = await db.one('SELECT id FROM permissions WHERE `key`=?', ['problem.manage.any']);
  await db.tx(async (t) => {
    const moved = await t.query('UPDATE problem SET scope=?, isPublic=? WHERE pid=? AND scope=?', [
      PROBLEM_SCOPE.MAIN, publish ? 1 : 0, row.pid, PROBLEM_SCOPE.PERSONAL,
    ]);
    if (!moved.affectedRows) throw new Error('题目状态已变更，请刷新');
    const updated = await t.query(
      'UPDATE problemPromotion SET status=?, pendingFlag=NULL, reviewer=?, reviewNote=?, updateTime=? WHERE id=? AND status=?',
      [PROMOTION_STATUS.APPROVED, uid, reviewNote, now, id, PROMOTION_STATUS.PENDING]
    );
    if (!updated.affectedRows) throw new Error('申请状态已变更，请刷新');
    if (publish) {
      await t.query('UPDATE submission SET isPublic=1 WHERE pid=? AND cid=0', [row.pid]).catch(() => {});
    }
    if (permRow) {
      await t.query(
        `INSERT INTO user_permissions (uid,permission_id,effect,resource_type,resource_id,granted_by)
         VALUES (?,?,'allow','problem',?,?)
         ON DUPLICATE KEY UPDATE granted_by=VALUES(granted_by)`,
        [row.uid, permRow.id, row.pid, uid]
      );
    }
  });
  policy.invalidate(row.uid);

  recordEvent(req, 'problem.promotion.approve', { pid: row.pid, promotionId: id, publish });
  await notification.push(row.uid, {
    type: 'problem_promotion',
    refType: 'problem',
    refId: row.pid,
    dedupeKey: `promotion_result:${id}`,
    title: '入库申请已通过',
    content: `${row.title} (P${row.pid}) 已转入主题库${publish ? '并公开' : '（暂未公开）'}`,
    link: `/problem/${row.pid}`,
    excludeUid: uid,
  });
  return ok(res, { promotionId: id, status: PROMOTION_STATUS.APPROVED, pid: row.pid, isPublic: publish });
});
