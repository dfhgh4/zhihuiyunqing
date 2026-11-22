-- ============================================================================
-- 应用运行时登录角色
-- 前置：已执行 0001_init.sql 与 gate0_rls.sql（app_runtime/app_internal 已存在）
--
-- k12_app     -> app_runtime，受 RLS 约束，业务 API 使用
-- k12_content -> app_content，BYPASSRLS，仅 SELECT 内容表，用于读取 draft 题库
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_content') THEN
    CREATE ROLE app_content NOLOGIN BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'k12_app') THEN
    CREATE ROLE k12_app LOGIN PASSWORD 'k12_app_dev_password';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'k12_content') THEN
    CREATE ROLE k12_content LOGIN PASSWORD 'k12_content_dev_password';
  END IF;
END $$;

GRANT app_runtime TO k12_app;
GRANT app_content TO k12_content;

-- BYPASSRLS 是角色属性，不会通过成员关系继承；内容登录角色需要显式设置。
ALTER ROLE k12_content BYPASSRLS;

GRANT USAGE ON SCHEMA public TO app_content;

GRANT SELECT ON
  subjects,
  knowledge_points,
  prerequisite_edges,
  curriculum_standards,
  kp_standards,
  questions,
  question_knowledge_points,
  misconceptions,
  content_items,
  content_versions,
  content_knowledge_points,
  textbook_editions,
  textbook_sections,
  content_chunks,
  kp_textbook_mappings,
  prompt_versions
TO app_content;

-- app_content 需要读取 app_runtime 的 helper 判断列权限时保持最小化；
-- 这里不授予任何租户数据表，避免内容服务越权读取学习记录。
