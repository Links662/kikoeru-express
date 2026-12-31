BEGIN;

-- 删除遗留的个人参数设置表。
-- 五个参数已回到全局运行时配置（t_app_setting）；本迁移不会迁移旧个人值，
-- 如需保留某个账号的旧值，请在执行本脚本前自行备份或先写回 t_app_setting。
DROP TABLE IF EXISTS t_user_setting;

COMMIT;
