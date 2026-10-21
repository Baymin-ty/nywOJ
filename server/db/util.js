const eventReporter = require('../eventReporter');

const handler = (fn) => async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (err) {
    const message = err && err.sqlMessage ? err.sqlMessage : err && err.message ? err.message : String(err);
    console.error('handler error:', err && err.stack ? err.stack : err);
    eventReporter.reportError(err, req, 'API handler caught an exception.').catch(() => {});
    if (res.headersSent) return;
    res.status(202).send({ message });
  }
};

const fail = (res, message, status = 202) => res.status(status).send({ message });
const ok = (res, payload = { message: 'success' }) => res.status(200).send(payload);

// Hard bounds on client-supplied paging. Without them pageSize=1000000 reads a
// whole table and pageSize=-5 produces `LIMIT -5`, which MariaDB rejects with a
// parse error (echoed back as the response message).
const MAX_PAGE_SIZE = 200;
const MAX_PAGE_ID = 1000000;
const DEFAULT_PAGE_SIZE = 20;

const paginate = (req, defaultSize = DEFAULT_PAGE_SIZE) => {
  const rawDefault = parseInt(defaultSize, 10);
  const fallback = Number.isFinite(rawDefault) && rawDefault > 0
    ? Math.min(rawDefault, MAX_PAGE_SIZE)
    : DEFAULT_PAGE_SIZE;
  let pageId = parseInt(req.body && req.body.pageId, 10);
  if (!Number.isFinite(pageId) || pageId < 1) pageId = 1;
  if (pageId > MAX_PAGE_ID) pageId = MAX_PAGE_ID;
  const requested = parseInt(req.body && req.body.pageSize, 10);
  const pageSize = Number.isFinite(requested) && requested > 0
    ? Math.min(requested, MAX_PAGE_SIZE)
    : fallback;
  return { pageId, pageSize, offset: (pageId - 1) * pageSize, limit: pageSize };
};

// conditions: array of [clause, ...values] — entries with empty/null/undefined values are skipped.
// Use the form ['col=?', value]; pass null/undefined/'' to omit the clause entirely.
const buildWhere = (conditions, prefix = '') => {
  const parts = [];
  const params = [];
  for (const cond of conditions) {
    if (!cond) continue;
    const [clause, ...vals] = cond;
    if (vals.length && vals.some((v) => v === undefined || v === null || v === '')) continue;
    parts.push(clause);
    params.push(...vals);
  }
  if (!parts.length) return { where: prefix ? ` WHERE ${prefix}` : '', params: [] };
  const head = prefix ? ` WHERE ${prefix} AND ` : ' WHERE ';
  return { where: head + parts.join(' AND '), params };
};

module.exports = { handler, fail, ok, paginate, buildWhere };
