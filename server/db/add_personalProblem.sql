-- =============================================================================
-- 个人题库（personal problem library）
--   problem.scope: 0 = 主题库（公共题库，历史行为）
--                  1 = 个人题库（作者私有，不进公共列表/搜索/统计）
--   problemPromotion: 个人题目申请转入主题库的审核单
--     status: pending / approved / rejected / cancelled
--     同一 pid 同时最多一条 pending（uq_pending 靠 pendingFlag 保证）
--   审核通过 = 原地转正：pid 不变，scope 改 0，数据/题解/提交全部保留。
-- 幂等：列或表已存在时跳过。可安全重复执行。
-- =============================================================================

SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'problem'
     AND COLUMN_NAME = 'scope'
);
SET @add_sql := IF(@col_exists = 0,
  'ALTER TABLE problem ADD COLUMN scope TINYINT NOT NULL DEFAULT 0',
  'SELECT ''problem.scope already exists, skip'' AS msg'
);
PREPARE stmt FROM @add_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 题目列表按 scope 过滤是最热的查询路径，补一个覆盖索引。
SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'problem'
     AND INDEX_NAME = 'idx_problem_scope'
);
SET @add_idx := IF(@idx_exists = 0,
  'ALTER TABLE problem ADD INDEX idx_problem_scope (scope, pid)',
  'SELECT ''problem.idx_problem_scope already exists, skip'' AS msg'
);
PREPARE stmt FROM @add_idx;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- pendingFlag: pending 时为 pid，其余状态为 NULL。
-- MySQL/MariaDB 的 UNIQUE 忽略 NULL，于是「每题至多一条待审」由数据库兜底，
-- 不依赖应用层的先查后插（并发下会漏）。
CREATE TABLE IF NOT EXISTS problemPromotion (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  pid         INT NOT NULL,
  uid         INT NOT NULL,                  -- 申请人（提交申请时的题目作者）
  status      VARCHAR(16) NOT NULL DEFAULT 'pending',
  pendingFlag INT NULL,                      -- = pid 当且仅当 status='pending'
  note        TEXT NULL,                     -- 申请说明
  reviewer    INT NULL,                      -- 审核人 uid
  reviewNote  TEXT NULL,                     -- 审核意见（驳回理由）
  createTime  DATETIME NOT NULL,
  updateTime  DATETIME NOT NULL,
  UNIQUE KEY uq_pending (pendingFlag),
  KEY idx_pid (pid, id),
  KEY idx_uid (uid, id),
  KEY idx_status (status, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
