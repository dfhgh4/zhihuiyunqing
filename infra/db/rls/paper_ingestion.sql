-- 试卷导入 RLS（幂等）：租户隔离 + 内部运营全通 + 题目配图复用题目权限。

CREATE OR REPLACE FUNCTION app_can_access_paper_import(p_import uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM paper_imports pi
    WHERE pi.id = p_import
      AND pi.org_id = app_current_org_id()
      AND (app_is_staff() OR pi.created_by = app_current_user_id())
  )
$$;

REVOKE ALL ON FUNCTION app_can_access_paper_import(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_can_access_paper_import(uuid) TO app_runtime;

ALTER TABLE paper_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_regions ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE paper_exports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_paper_imports_select ON paper_imports;
DROP POLICY IF EXISTS rls_paper_imports_insert ON paper_imports;
DROP POLICY IF EXISTS rls_paper_imports_update ON paper_imports;
DROP POLICY IF EXISTS rls_paper_imports_delete ON paper_imports;

CREATE POLICY rls_paper_imports_select ON paper_imports
  FOR SELECT TO app_runtime
  USING (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  );

CREATE POLICY rls_paper_imports_insert ON paper_imports
  FOR INSERT TO app_runtime
  WITH CHECK (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND app_is_staff()
      AND created_by = app_current_user_id()
    )
  );

CREATE POLICY rls_paper_imports_update ON paper_imports
  FOR UPDATE TO app_runtime
  USING (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  )
  WITH CHECK (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  );

CREATE POLICY rls_paper_imports_delete ON paper_imports
  FOR DELETE TO app_runtime
  USING (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  );

DROP POLICY IF EXISTS rls_question_regions_all ON question_regions;
CREATE POLICY rls_question_regions_all ON question_regions
  FOR ALL TO app_runtime
  USING (app_can_access_paper_import(import_id))
  WITH CHECK (app_can_access_paper_import(import_id));

DROP POLICY IF EXISTS rls_question_drafts_select ON question_drafts;
DROP POLICY IF EXISTS rls_question_drafts_insert ON question_drafts;
DROP POLICY IF EXISTS rls_question_drafts_update ON question_drafts;
DROP POLICY IF EXISTS rls_question_drafts_delete ON question_drafts;

CREATE POLICY rls_question_drafts_select ON question_drafts
  FOR SELECT TO app_runtime
  USING (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  );

CREATE POLICY rls_question_drafts_insert ON question_drafts
  FOR INSERT TO app_runtime
  WITH CHECK (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND app_is_staff()
      AND created_by = app_current_user_id()
    )
  );

CREATE POLICY rls_question_drafts_update ON question_drafts
  FOR UPDATE TO app_runtime
  USING (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  )
  WITH CHECK (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  );

CREATE POLICY rls_question_drafts_delete ON question_drafts
  FOR DELETE TO app_runtime
  USING (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  );

DROP POLICY IF EXISTS rls_question_assets_select ON question_assets;
DROP POLICY IF EXISTS rls_question_assets_write ON question_assets;

CREATE POLICY rls_question_assets_select ON question_assets
  FOR SELECT TO app_runtime
  USING (app_can_read_question(question_id));

CREATE POLICY rls_question_assets_write ON question_assets
  FOR ALL TO app_runtime
  USING (app_can_manage_question(question_id))
  WITH CHECK (app_can_manage_question(question_id));

DROP POLICY IF EXISTS rls_paper_exports_select ON paper_exports;
DROP POLICY IF EXISTS rls_paper_exports_insert ON paper_exports;
DROP POLICY IF EXISTS rls_paper_exports_update ON paper_exports;
DROP POLICY IF EXISTS rls_paper_exports_delete ON paper_exports;

CREATE POLICY rls_paper_exports_select ON paper_exports
  FOR SELECT TO app_runtime
  USING (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  );

CREATE POLICY rls_paper_exports_insert ON paper_exports
  FOR INSERT TO app_runtime
  WITH CHECK (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND app_is_staff()
      AND created_by = app_current_user_id()
    )
  );

CREATE POLICY rls_paper_exports_update ON paper_exports
  FOR UPDATE TO app_runtime
  USING (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  )
  WITH CHECK (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  );

CREATE POLICY rls_paper_exports_delete ON paper_exports
  FOR DELETE TO app_runtime
  USING (
    app_is_internal()
    OR (
      org_id = app_current_org_id()
      AND (app_is_staff() OR created_by = app_current_user_id())
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON
  paper_imports,
  question_regions,
  question_drafts,
  question_assets,
  paper_exports
TO app_runtime;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  paper_imports,
  question_regions,
  question_drafts,
  question_assets,
  paper_exports
TO app_internal;
