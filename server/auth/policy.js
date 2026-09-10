const db = require('../db');
const { PERMISSIONS, RESOURCE_TYPES, DEFAULT_USER_PERMS } = require('./permissions');
const { ensureGroupSchema } = require('../groupSchema');

// Process-wide cache: uid -> { perms, expiresAt }.
// Invalidated explicitly by setUserRoles / grantUserPermission etc.
const CACHE_TTL_MS = 60 * 1000;
const cache = new Map();

const buildEmpty = (uid) => ({
  isRoot: Number(uid) === 1,
  global: new Set(),
  denies: new Set(),
  scoped: new Map(), // permKey -> Set<"type:id">
  groupIds: new Set(),
});

const loadEffectivePermissions = async (uid) => {
  if (!uid) return buildEmpty(uid);

  const cached = cache.get(uid);
  if (cached && cached.expiresAt > Date.now()) return cached.perms;

  await ensureGroupSchema();

  const perms = buildEmpty(uid);
  if (perms.isRoot) {
    for (const key of Object.keys(PERMISSIONS)) perms.global.add(key);
  }

  // Baseline every logged-in user gets without any role row. Registration does
  // not write user_roles, so a role-based default would reach nobody. Denies are
  // applied later in can(), so an admin can still revoke these per user.
  for (const key of DEFAULT_USER_PERMS) perms.global.add(key);

  // Permissions inherited from roles (always allow; deny is only expressible at user level).
  const rolePerms = await db.query(
    `SELECT DISTINCT p.\`key\`
     FROM user_roles ur
     JOIN role_permissions rp ON rp.role_id = ur.role_id
     JOIN permissions p ON p.id = rp.permission_id
     WHERE ur.uid = ?`,
    [uid]
  );
  for (const r of rolePerms) perms.global.add(r.key);

  const groupRows = await db.query('SELECT gid FROM group_members WHERE uid=?', [uid]);
  for (const g of groupRows) perms.groupIds.add(g.gid);
  if (groupRows.length) {
    const groupPerms = await db.query(
      `SELECT p.\`key\` AS \`key\`, gp.effect, gp.resource_type, gp.resource_id, gp.expires_at
       FROM group_members gm
       JOIN group_permissions gp ON gp.gid = gm.gid
       JOIN permissions p ON p.id = gp.permission_id
       WHERE gm.uid = ?`,
      [uid]
    );
    const now = Date.now();
    for (const row of groupPerms) {
      if (row.expires_at && new Date(row.expires_at).getTime() < now) continue;
      if (row.resource_type && !RESOURCE_TYPES.includes(row.resource_type)) continue;
      if (row.effect === 'deny') {
        perms.denies.add(row.key);
        continue;
      }
      if (row.resource_type && row.resource_id != null) {
        let bucket = perms.scoped.get(row.key);
        if (!bucket) {
          bucket = new Set();
          perms.scoped.set(row.key, bucket);
        }
        bucket.add(`${row.resource_type}:${row.resource_id}`);
      } else {
        perms.global.add(row.key);
      }
    }
  }

  // Direct user grants and denies; honor expires_at.
  const direct = await db.query(
    `SELECT p.\`key\` AS \`key\`, up.effect, up.resource_type, up.resource_id, up.expires_at
     FROM user_permissions up
     JOIN permissions p ON p.id = up.permission_id
     WHERE up.uid = ?`,
    [uid]
  );
  const now = Date.now();
  for (const row of direct) {
    if (row.expires_at && new Date(row.expires_at).getTime() < now) continue;
    if (row.resource_type && !RESOURCE_TYPES.includes(row.resource_type)) continue;
    if (row.effect === 'deny') {
      // Denies are global by design (resource-scoped denies add complexity we don't need yet).
      perms.denies.add(row.key);
      continue;
    }
    if (row.resource_type && row.resource_id != null) {
      let bucket = perms.scoped.get(row.key);
      if (!bucket) {
        bucket = new Set();
        perms.scoped.set(row.key, bucket);
      }
      bucket.add(`${row.resource_type}:${row.resource_id}`);
    } else {
      perms.global.add(row.key);
    }
  }

  cache.set(uid, { perms, expiresAt: Date.now() + CACHE_TTL_MS });
  return perms;
};

const invalidate = (uid) => {
  if (uid == null) cache.clear();
  else cache.delete(uid);
};

const invalidateGroup = async (gid) => {
  if (!gid) return cache.clear();
  try {
    await ensureGroupSchema();
    const uids = await db.column('SELECT uid FROM group_members WHERE gid=?', [gid], 'uid');
    for (const uid of uids) cache.delete(uid);
  } catch (_) {
    cache.clear();
  }
};

// scope: { type, id } | undefined
const can = (perms, key, scope) => {
  if (!perms) return false;
  if (perms.isRoot) return true;
  if (perms.denies.has(key)) return false;
  if (perms.global.has(key)) return true;
  if (scope && scope.type && scope.id != null) {
    const bucket = perms.scoped.get(key);
    if (bucket && bucket.has(`${scope.type}:${scope.id}`)) return true;
  }
  return false;
};

// Scoped-only check: ignores a GLOBAL grant of the same key and asks solely
// whether this exact resource was granted. Used where a global grant must not
// leak — e.g. a personal-library problem is readable by its invited
// collaborators (scoped problem.view.any) but NOT by everyone holding the
// global problem.view.any that the problem_setter role carries.
const canScoped = (perms, key, scope) => {
  if (!perms || !scope || !scope.type || scope.id == null) return false;
  if (perms.denies.has(key)) return false;
  const bucket = perms.scoped.get(key);
  return !!(bucket && bucket.has(`${scope.type}:${scope.id}`));
};

// Convenience: flatten effective permission keys into an array (global only).
// Used by getUserInfo to feed the frontend `$can` helper.
const listGlobalKeys = (perms) => {
  if (!perms) return [];
  if (perms.isRoot) return Object.keys(PERMISSIONS);
  return Array.from(perms.global).filter((k) => !perms.denies.has(k));
};

module.exports = {
  loadEffectivePermissions,
  invalidate,
  invalidateGroup,
  can,
  canScoped,
  listGlobalKeys,
};
