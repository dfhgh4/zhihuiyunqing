-- ============================================================================
-- M4 权益配额
--
-- 目标：权益预占必须原子化，避免并发请求把 used 超过 quota。
-- 依赖：gate0_rls.sql、m1_policies.sql。
-- ============================================================================

CREATE OR REPLACE FUNCTION app_consume_entitlement(p_feature text)
RETURNS TABLE(allowed boolean, remaining integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := app_current_org_id();
  v_user uuid := app_current_user_id();
  v_exists boolean;
  v_quota integer;
  v_used integer;
BEGIN
  -- 个人权益优先：C 端用户自己的套餐一旦配置，就不再回落到机构配额。
  IF v_user IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM entitlements e
      WHERE e.user_id = v_user
        AND e.feature = p_feature
        AND e.period_start <= now()
        AND e.period_end > now()
    ) INTO v_exists;

    IF v_exists THEN
      UPDATE entitlements e
      SET used = e.used + 1,
          updated_at = now()
      WHERE e.user_id = v_user
        AND e.feature = p_feature
        AND e.period_start <= now()
        AND e.period_end > now()
        AND (e.quota IS NULL OR e.used < e.quota)
      RETURNING e.quota, e.used INTO v_quota, v_used;

      IF NOT FOUND THEN
        RETURN QUERY SELECT false, 0;
        RETURN;
      END IF;

      RETURN QUERY
        SELECT true, CASE WHEN v_quota IS NULL THEN NULL ELSE (v_quota - v_used) END;
      RETURN;
    END IF;
  END IF;

  IF v_org IS NULL THEN
    RETURN QUERY SELECT false, 0;
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM entitlements e
    WHERE e.org_id = v_org
      AND e.feature = p_feature
      AND e.period_start <= now()
      AND e.period_end > now()
  ) INTO v_exists;

  -- 没有配置权益时按个人自用默认放行，不阻塞既有闭环。
  IF NOT v_exists THEN
    RETURN QUERY SELECT true, NULL::integer;
    RETURN;
  END IF;

  UPDATE entitlements e
  SET used = e.used + 1,
      updated_at = now()
  WHERE e.org_id = v_org
    AND e.feature = p_feature
    AND e.period_start <= now()
    AND e.period_end > now()
    AND (e.quota IS NULL OR e.used < e.quota)
  RETURNING e.quota, e.used INTO v_quota, v_used;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT true, CASE WHEN v_quota IS NULL THEN NULL ELSE (v_quota - v_used) END;
END;
$$;

REVOKE ALL ON FUNCTION app_consume_entitlement(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_consume_entitlement(text) TO app_runtime;

-- 读取当前用户生效的权益（个人优先，其次机构），供服务端展示剩余额度。
CREATE OR REPLACE FUNCTION app_effective_entitlement(p_feature text)
RETURNS TABLE(
  source text,
  quota integer,
  used integer,
  period_start timestamptz,
  period_end timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_user uuid := app_current_user_id();
  v_org uuid := app_current_org_id();
BEGIN
  RETURN QUERY
  WITH active AS (
    SELECT
      CASE WHEN e.user_id IS NOT NULL THEN 'user' ELSE 'org' END AS src,
      CASE WHEN e.user_id IS NOT NULL THEN 0 ELSE 1 END AS priority,
      e.quota,
      e.used,
      e.period_start,
      e.period_end
    FROM entitlements e
    WHERE e.feature = p_feature
      AND e.period_start <= now()
      AND e.period_end > now()
      AND (e.user_id = v_user OR e.org_id = v_org)
  )
  SELECT src, quota, used, period_start, period_end
  FROM active
  ORDER BY priority, period_end DESC
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION app_effective_entitlement(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_effective_entitlement(text) TO app_runtime;
