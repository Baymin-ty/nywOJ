-- =============================================================================
-- submission.code: TEXT (64KB) -> MEDIUMTEXT (16MB)
--
-- The submit endpoints accept source files up to 100KB (judge/core.js submit,
-- submitMulti, contest submit), but the column only held 64KB. With strict SQL
-- mode (the default on MariaDB 10.6+/MySQL 5.7+) anything between 64KB and
-- 100KB failed with "Data too long for column 'code'", and the global error
-- handler echoed that SQL message to the client.
--
-- Idempotent: no-op when the column is already MEDIUMTEXT or wider.
-- Safe to re-run; does not touch rows.
-- =============================================================================

SET @needs := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'submission'
     AND COLUMN_NAME = 'code'
     AND DATA_TYPE IN ('tinytext', 'text')
);

SET @sql := IF(@needs > 0,
  'ALTER TABLE submission MODIFY `code` MEDIUMTEXT NOT NULL',
  'SELECT ''submission.code already MEDIUMTEXT or wider, skip'' AS msg'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
