# ADR 0001：交互式批注使用独立表

| 项目 | 内容 |
|---|---|
| 状态 | Accepted |
| 日期 | 2026-11-18 |
| 决策者 | 项目所有者 |
| 关联 | [PAPER-ANNOTATION-PLAN.md](../PAPER-ANNOTATION-PLAN.md) PB-1 |
| 影响范围 | 数据库、RLS、Drizzle、批注 API、诊断报告、打印 |

---

## 1. 背景

“试卷批注”需要允许学生对某次作答添加文字批注，并在题目、诊断报告和打印版中回看。当前有两个候选：

1. 写入 `attempts.client_meta` JSONB。
2. 新建 `attempt_annotations` 独立表。

`attempts` 是判分证据：写入后不应被修改；当前表只有 `created_at`，没有 `updated_at`、`deleted_at` 或编辑历史。`client_meta` 的语义是“设备/来源”，不是用户创作内容。

---

## 2. 决策

**采用独立表 `attempt_annotations`。**

`attempts.client_meta` 继续只存设备、来源、客户端版本等元数据，不承载批注。

---

## 3. 理由

| 维度 | 独立表 | `client_meta` |
|---|---|---|
| 证据不可变 | 批注独立，不改 attempt | 需要更新 attempt 行，破坏证据不可变 |
| 编辑/删除 | 有 `updated_at` / `deleted_at` | 无生命周期字段，需改表 |
| 多条批注 | 天然支持 | JSONB 数组，查询和并发编辑复杂 |
| 作者/可见性 | `user_id` + `visibility` | 混在 JSONB，RLS 难以表达 |
| 权限 | 独立 RLS 策略 | 只能复用 attempt 行级权限 |
| 索引/打印 | `attempt_id` 索引，join 直接 | JSONB 解析，跨诊断聚合麻烦 |
| 后续扩展 | 教师/家长批注、模板、审计 | 容易变成不可维护的 JSON 结构 |

现在新增一张表的成本，低于后期把 JSONB 拆成独立实体并迁移历史数据的成本。

---

## 4. 数据模型（提议）

```sql
CREATE TABLE attempt_annotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'guardian', 'teacher')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX attempt_annotations_attempt_idx
  ON attempt_annotations(attempt_id, created_at);
CREATE INDEX attempt_annotations_user_time_idx
  ON attempt_annotations(user_id, created_at DESC);
```

约束：

- `org_id` 必须与所属 attempt 的 `org_id` 一致，由 RLS 的 `EXISTS` 检查保证。
- `user_id` 是批注作者；学生只能给自己的 attempt 写批注。
- `visibility` 默认 `private`；`guardian` / `teacher` 为后续可见性扩展。
- 删除采用软删除 `deleted_at`，不做物理删除。
- `updated_at` 接入现有 `set_updated_at` 触发器。

---

## 5. RLS（提议）

```sql
-- SELECT：本人；非 private 且可访问该学生；机构管理员
USING (
  org_id = app_current_org_id()
  AND (
    user_id = app_current_user_id()
    OR (visibility <> 'private' AND app_can_access_student(user_id))
    OR app_is_org_admin()
  )
)
-- 注意：不能加 deleted_at IS NULL，见下方实施记录。

-- INSERT：只能给自己的 attempt 写
WITH CHECK (
  org_id = app_current_org_id()
  AND user_id = app_current_user_id()
  AND EXISTS (
    SELECT 1 FROM attempts a
    WHERE a.id = attempt_id
      AND a.org_id = attempt_annotations.org_id
      AND a.user_id = attempt_annotations.user_id
  )
)

-- UPDATE / DELETE：仅作者
USING (
  org_id = app_current_org_id()
  AND user_id = app_current_user_id()
  AND deleted_at IS NULL
)
WITH CHECK (
  org_id = app_current_org_id()
  AND user_id = app_current_user_id()
)
```

---

## 6. 后果

### 必须同步修改

- 新增迁移 `infra/db/migrations/0002_attempt_annotations.sql`。
- `infra/db/rls/` 新增批注策略；`app_runtime` 可读写。
- Drizzle 重新 pull，生成 `attemptAnnotations` 表与 relations。
- Gate 0 基线从 59 表变为 60 表；表数、RLS 数、策略数断言同步更新。
- 新增 `apps/web/lib/annotation-service.ts` 与 API：
  - `GET /api/attempts/:id/annotations`
  - `POST /api/attempts/:id/annotations`
  - `PATCH /api/annotations/:id`
  - `DELETE /api/annotations/:id`
- 诊断详情 join 批注；打印版包含批注。
- 测试：本人 CRUD、跨用户拒绝、跨 org 拒绝、private 可见性、软删除、幂等。

### 实施记录（2026-11-18）

- PB-1 ~ PB-6 已完成；E2E `scripts/annotation-e2e.mjs` 23 项断言全通过。
- **软删除与 RLS 的坑**：SELECT 策略最初包含 `deleted_at IS NULL`。PostgreSQL 在执行 UPDATE 时会把 SELECT 策略也应用到新行，导致“软删除”本身触发 `42501 new row violates row-level security policy`。最终 SELECT 策略去掉该条件，已删除批注统一由查询层过滤（批注列表、诊断证据链）。UPDATE 策略仍在 `USING` 中保留 `deleted_at IS NULL`，禁止二次删除或复活。
- 越权访问统一返回 404（跨用户、跨机构），不泄露 attempt/批注是否存在。
- 诊断证据链按 `attemptId` 聚合批注；打印样式保证批注黑字白底、`break-inside: avoid`。

### 不采用 `client_meta` 的具体风险

- 更新 attempt 行会修改判分证据，破坏“证据不可变”约定。
- `attempts` 没有编辑历史和软删除，无法回答“谁在什么时候改了批注”。
- 多条批注、教师/家长可见性会把 JSONB 变成事实上的无 schema 表。
- RLS 只能按 attempt 行授权，无法区分 private/guardian/teacher。

---

## 7. 回滚

- 代码回滚：移除批注 API/UI。
- 数据库：`DROP TABLE attempt_annotations;`，不影响 `attempts`、诊断、掌握度。
- Gate 0 计数恢复为 59 表。
