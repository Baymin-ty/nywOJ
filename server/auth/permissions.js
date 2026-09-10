// Permission catalog & builtin roles.
// Edit here, restart server, and `syncPermissionCatalog()` will reconcile the DB.
// `scopable: true` means a permission can be granted with a (resource_type, resource_id) scope.

const PERMISSIONS = {
  'problem.create': { group: 'problem', name: '创建题目', description: '创建新题目' },
  'problem.manage.any': { group: 'problem', name: '管理任意题目', description: '编辑/删除/管理测试数据 任意题目', scopable: true },
  'problem.manage.self': { group: 'problem', name: '管理自己的题目', description: '编辑/删除/管理自己创建题目的测试数据' },
  'problem.tag.manage': { group: 'problem', name: '管理题目标签', description: '创建、编辑、删除题目标签目录' },
  // problem.view.any is scopable: a manager can grant it on a single pid so
  // the grantee becomes a "view-only collaborator" who can read the problem,
  // its submission list, and submission details — but NOT manage it.
  // Granted globally (e.g. problem_setter role), it covers every problem.
  'problem.view.any': { group: 'problem', name: '查看所有题目', description: '查看题目（含非公开）及其非比赛提交。可被全局或单题授予', scopable: true },
  'problem.solmanage': { group: 'problem', name: '管理题解绑定', description: '绑定/解绑自己可查看题目的题解，不包含编辑他人 paste' },
  // 个人题库：每个登录用户默认持有（见 DEFAULT_USER_PERMS），无需管理员授予。
  // 个人题目（problem.scope=1）只有作者和被邀请的协作者可见，作者对其拥有
  // 完整管理权（等价于 manage.self，但不受 problem.manage.self 约束）。
  // 想封禁某人出题，对其 deny 这个 key 即可（deny 优先级最高）。
  'problem.personal': { group: 'problem', name: '个人题库', description: '创建并完全管理自己的个人题目（不进主题库，仅自己与受邀协作者可见）' },
  'problem.promotion.review': { group: 'problem', name: '审核个人题目入库', description: '审批个人题目转入主题库的申请' },

  'contest.create': { group: 'contest', name: '创建比赛' },
  'contest.manage.any': { group: 'contest', name: '管理任意比赛', description: '编辑/管理选手/查看提交/重测提交 任意比赛', scopable: true },
  'contest.manage.self': { group: 'contest', name: '管理自己的比赛', description: '编辑/管理选手/查看提交/重测提交 自己创建的比赛' },

  // Submission visibility:
  //   .any        — every submission (contest & non-contest)
  //   .notcontest — every non-contest submission
  // Contest-internal viewing is governed by contest.manage.* and contest
  // join/visibility rules — there is no longer a "cross-contest viewer"
  // permission separate from submission.view.any.
  'submission.view.any': { group: 'judge', name: '查看任意提交', description: '查看所有提交详情/代码（含比赛与非比赛）' },
  'submission.view.notcontest': { group: 'judge', name: '查看非比赛提交', description: '查看所有非比赛提交详情/代码' },
  // Rejudge:
  //   .any  — rejudge any submission (contest & non-contest)
  //   .self — rejudge own non-contest submissions
  // Contest/problem managers automatically rejudge inside their scope; that is
  // resolved at runtime, not via a scopable submission.rejudge permission.
  'submission.rejudge.any': { group: 'judge', name: '重测任意提交', description: '重测任意提交（含比赛与非比赛）' },
  'submission.rejudge.self': { group: 'judge', name: '重测自己的提交', description: '重测自己提交的非比赛代码' },
  'submission.manage.any': { group: 'judge', name: '管理任意提交', description: '设置提交公开性 / 删除提交' },
  'judge.monitor.view': { group: 'judge', name: '查看评测监控', description: '查看评测队列、沙箱探针和评测机状态' },
  'judge.client.manage': { group: 'judge', name: '管理评测机', description: '新增、编辑、禁用、删除评测机并重置 Key' },

  // User admin:
  //   user.manage      — user list/edit/ban (merged from user.{list,edit,ban})
  //   user.role.admin  — role assign + direct grants (merged from
  //                      user.role.assign + user.permission.grant)
  'user.manage': { group: 'user', name: '用户管理', description: '查看用户列表 / 编辑用户资料 / 封禁与解封用户' },
  'user.role.admin': { group: 'user', name: '用户授权管理', description: '分配用户角色 / 单点授权' },
  'group.manage': { group: 'user', name: '用户组管理', description: '创建用户组、管理成员和组权限' },

  'announcement.manage': { group: 'system', name: '管理公告' },
  'system.homepage.manage': { group: 'system', name: '管理首页设置', description: '配置首页模块、公告位和展示内容' },
  'system.rating.manage': { group: 'system', name: '管理 Rating 系统', description: '结算、重建、清理和同步比赛 Rating' },
  'system.migration.manage': { group: 'system', name: '管理迁移工具', description: '导出和导入站点迁移数据' },
  'paste.edit.any': { group: 'system', name: '编辑他人 paste' },
  'discussion.view.any': { group: 'system', name: '查看讨论', description: '查看隐藏讨论' },
  'discussion.reply.any': { group: 'system', name: '回复讨论', description: '回复隐藏讨论' },
  'discussion.manage': { group: 'system', name: '管理讨论', description: '编辑/隐藏/删除讨论与回复' },
  'audit.view': { group: 'system', name: '查看审计日志' },
};

// 所有登录用户默认持有的权限。不通过角色发放（注册不会自动写 user_roles），
// 而是在 policy.loadEffectivePermissions 里对任何 uid 直接注入；deny 依然能覆盖。
const DEFAULT_USER_PERMS = [
  'problem.personal',
];

const PROBLEM_SETTER_PERMS = [
  'problem.create',
  'problem.manage.self',
  'problem.view.any',
];

const CONTEST_MANAGER_PERMS = [
  'contest.create',
  'contest.manage.self',
];

const JUDGE_ADMIN_PERMS = [
  'submission.view.any',
  'submission.rejudge.any',
  'submission.manage.any',
  'judge.monitor.view',
  'judge.client.manage',
];

const SOLUTION_ADMIN_PERMS = [
  'problem.solmanage',
];

// 管理员 = 全部能力的并集，但有意排除三项：用户授权管理(user.role.admin)、
// 重测自己的提交(submission.rejudge.self)、查看非比赛提交(submission.view.notcontest)。
const MODERATOR_PERMS = Array.from(new Set([
  ...PROBLEM_SETTER_PERMS,
  ...CONTEST_MANAGER_PERMS,
  ...JUDGE_ADMIN_PERMS,
  ...SOLUTION_ADMIN_PERMS,
  // 题/赛升级到 manage.any（子角色只有 manage.self）
  'problem.manage.any',
  'problem.tag.manage',
  'problem.promotion.review',
  'contest.manage.any',
  // 用户管理（不含 user.role.admin）
  'user.manage',
  'group.manage',
  // 系统
  'announcement.manage',
  'system.homepage.manage',
  'audit.view',
  'paste.edit.any',
  'discussion.manage',
]));

const SUPER_ADMIN_PERMS = Object.keys(PERMISSIONS);

const BUILTIN_ROLES = {
  user: { name: '普通用户', description: '默认角色，仅含全体用户默认权限（个人题库）', permissions: DEFAULT_USER_PERMS },
  problem_setter: { name: '出题人', description: '可创建/编辑题目并管理数据', permissions: PROBLEM_SETTER_PERMS },
  contest_manager: { name: '比赛管理员', description: '可创建并管理比赛', permissions: CONTEST_MANAGER_PERMS },
  judge_admin: { name: '判题管理员', description: '可重测并查看所有提交', permissions: JUDGE_ADMIN_PERMS },
  solution_admin: { name: '题解管理员', description: '可管理自己可查看题目的题解绑定', permissions: SOLUTION_ADMIN_PERMS },
  moderator: { name: '管理员', description: '出题/办赛/判题三合一', permissions: MODERATOR_PERMS },
  super_admin: { name: '超级管理员', description: '拥有全部权限', permissions: SUPER_ADMIN_PERMS },
};

// 一次性回填用：旧 userInfo.gid → 内置角色 key。userInfo.gid 删除后即失效。
const LEGACY_GID_ROLE = { 1: 'user', 2: 'moderator', 3: 'super_admin' };

const RESOURCE_TYPES = ['problem', 'contest'];

// Permissions that can be granted by a resource owner (via the resource collaborator UI),
// without needing the global `user.permission.grant` permission.
// Permissions a resource OWNER may grant to collaborators on that resource
// (without holding the global user.permission.grant). The owner-as-grantor
// path also ignores collaborator-derived manage.any: a collaborator who got
// manage.any scoped to one problem/contest cannot then add or remove other
// collaborators - only the actual owner can. See canManageResourceCollab in
// server/api/account/roles.js for the runtime check.
// On problems, owners may add either a "manage" collaborator (problem.manage.any)
// or a "view" collaborator (problem.view.any). The view scope is read-only and
// also unlocks submission viewing for that pid; see problemAuth + the submission
// list/info handlers.
const RESOURCE_GRANTABLE = {
  problem: ['problem.manage.any', 'problem.view.any'],
  contest: ['contest.manage.any'],
};

module.exports = {
  PERMISSIONS,
  DEFAULT_USER_PERMS,
  BUILTIN_ROLES,
  LEGACY_GID_ROLE,
  RESOURCE_TYPES,
  RESOURCE_GRANTABLE,
};
