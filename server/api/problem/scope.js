// 题库归属（problem.scope）与个人题库的共享判定。
//
//   MAIN(0)     主题库：历史行为不变。isPublic 决定是否对全站开放。
//   PERSONAL(1) 个人题库：作者私有。不进公共题目列表 / 出题人筛选 / 首页，
//               提交不计入用户 AC 数与公共提交列表，也不能被加进比赛。
//
// 审核通过 = 原地把 scope 从 PERSONAL 改成 MAIN（pid、数据、题解、提交全留），
// 见 api/problem/personal.js 的 reviewPromotion。
const PROBLEM_SCOPE = {
  MAIN: 0,
  PERSONAL: 1,
};

const isPersonalScope = (scope) => Number(scope) === PROBLEM_SCOPE.PERSONAL;

// 拼进「统计用户做题数」那类子查询，把个人题库的提交排除掉。
// 调用方的提交表必须以 `s` 为别名（站内 7 处 COUNT(DISTINCT s.pid) 都是）。
// 走 problem 主键，等值探测一行，比 NOT IN (SELECT ...) 便宜得多。
const MAIN_SCOPE_SUBMISSION_FILTER =
  ` AND EXISTS (SELECT 1 FROM problem sp WHERE sp.pid = s.pid AND sp.scope = ${PROBLEM_SCOPE.MAIN})`;

// 申请单状态机：pending 可被作者撤回或被管理员审核；其余状态是终态。
const PROMOTION_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
};

const PROMOTION_STATUS_LABEL = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
  cancelled: '已撤回',
};

module.exports = {
  PROBLEM_SCOPE,
  isPersonalScope,
  MAIN_SCOPE_SUBMISSION_FILTER,
  PROMOTION_STATUS,
  PROMOTION_STATUS_LABEL,
};
