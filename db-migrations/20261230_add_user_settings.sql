BEGIN;

-- 每用户个人设置：pageSize / listPageSize / recentCount / rewindSeekTime / forwardSeekTime。
-- value 使用 JSON 文本保存，与 t_app_setting 的风格保持一致。
CREATE TABLE IF NOT EXISTS t_user_setting (
  user_name TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_name, key),
  FOREIGN KEY (user_name) REFERENCES t_user(name) ON UPDATE CASCADE ON DELETE CASCADE
);

-- 把旧的全站值复制给迁移时已存在的每个用户。
-- 用户已经有同名设置时保留用户自己的值（INSERT OR IGNORE），不覆盖。
INSERT OR IGNORE INTO t_user_setting (user_name, key, value, updated_at)
SELECT u.name, s.key, s.value, CURRENT_TIMESTAMP
FROM t_user AS u
CROSS JOIN t_app_setting AS s
WHERE s.key IN ('pageSize', 'listPageSize', 'recentCount', 'rewindSeekTime', 'forwardSeekTime');

-- 这五项不再作为全站设置，从 t_app_setting 中移除；其余全局设置保持不变。
DELETE FROM t_app_setting
WHERE key IN ('pageSize', 'listPageSize', 'recentCount', 'rewindSeekTime', 'forwardSeekTime');

COMMIT;
