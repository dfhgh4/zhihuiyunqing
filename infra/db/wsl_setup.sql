-- WSL2 本地开发初始化：创建 k12 超级用户和 k12 数据库。
-- 仅用于本地开发，不要在生产执行。
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'k12') THEN
    CREATE ROLE k12 LOGIN SUPERUSER PASSWORD 'k12_dev_password';
  ELSE
    ALTER ROLE k12 WITH LOGIN SUPERUSER PASSWORD 'k12_dev_password';
  END IF;
END
$$;

SELECT 'CREATE DATABASE k12 OWNER k12'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'k12')\gexec
