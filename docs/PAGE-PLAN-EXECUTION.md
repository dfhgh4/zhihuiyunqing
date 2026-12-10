# K12 页面规划执行计划（P0–P2）

| 项目 | 内容 |
|---|---|
| 文档定位 | 基于页面信息架构评审结论的可执行计划；回答“先改哪些页面、改哪些文件、怎么验收” |
| 依据 | [DEVELOPMENT-PLAN.md](./DEVELOPMENT-PLAN.md) 第 11 节、[DESIGN.md](./DESIGN.md)、当前 `apps/web/app` 路由与组件 |
| 目标 | 把现有“功能页集合”收敛为按任务闭环组织、权限清晰、可深链、状态完整的信息架构 |
| 范围 | 导航与路由守卫、作业/班级/内容/机构详情页、学情与报告入口、异常页、页面清单文档 |
| 非目标 | 支付/订阅页面、全量视觉改版、数据库表结构变更、全局搜索、内容推荐算法 |
| 状态 | 已完成；执行结果与偏差见第 0 节 |
| 更新日期 | 2026-11-27 |

> 本计划只管“页面与路由怎么调整”。表结构、判分、诊断、RLS 细节以 `DEVELOPMENT-PLAN.md` 为准。
> 每个任务只有通过第 9 节 Gate 才算完成；未附验收输出或截图不算完成。

---

## 0. 执行结果

**执行状态：全部任务完成。**

验证结果：

| 命令 | 结果 |
|---|---|
| `pnpm --filter @k12/web typecheck` | 通过 |
| `pnpm lint` | 通过，0 warning / 0 error |
| `pnpm test` | 48 个测试文件、280 项测试全部通过 |
| `pnpm --filter @k12/web build` | 通过，新增路由全部进入构建清单 |
| `node scripts/page-plan-e2e.mjs` | 11/11 检查通过，报告 `docs/reports/page-plan-batch-a.json` |
| `pnpm e2e:teacher` | 39/39 检查通过 |
| `pnpm e2e:content` | 24/24 检查通过，报告 `.impeccable/review/content-e2e.json` |

执行中的合理偏差：

1. **机构权益页复用现有 `/admin/license`**：仓库已有许可与用量页面，不新建 `/admin/entitlements`；在该页面补充“发放/调整权益”表单，避免重复页面。
2. **内容运营允许个人空间所有者使用**：`/internal` 服务端守卫按角色（owner/admin/content_editor）放行，不再强制机构类型，避免破坏个人自用内容管理；机构端导航仍按机构类型显示。
3. **家长周报不新建重复页面**：保留 `/parent/reports` 多孩子视图，增加 `studentId`、`weekStart` 查询参数与选择器。
4. **设置中心已支持个人资料、邮箱修改与自助注销（2026-11-30 更新）**：`PATCH /api/me/profile` 更新姓名/手机号与通知偏好，偏好存储在 `users.notification_preferences` 并在通知投递前读取；修改邮箱需通过新邮箱 OTP（`/api/me/email/change/*`，验证码绑定当前用户）；自助注销需通过当前邮箱/手机号 OTP（`/api/me/delete/*`），有教学资产或仍是机构唯一所有者时阻断。新增迁移 `0020_account_self_service.sql` 与 RLS 函数 `infra/db/rls/self_service.sql`。

---

## 0.1 完成定义（DoD）

一个页面任务必须同时满足：

1. `pnpm typecheck`、`pnpm lint`、相关测试、`pnpm --filter @k12/web build` 通过。
2. 新页面具备 loading、空态、错误重试、无权限（403）、不存在（404）中的适用状态。
3. 390 / 768 / 1440 三档视口无横向溢出；移动端底部导航不遮挡正文。
4. 路由有明确的入口、返回路径和可刷新深链；刷新后不丢失关键上下文。
5. 权限符合现有约束：学员只能看自己的数据；家长只能看已授权孩子；教师只能看任教班级；机构管理员默认不看学生个人学习数据。
6. 文档或本计划状态已更新；新增路由写入第 2 节访问矩阵。
7. E2E 结果写入 `docs/reports/page-plan-<批次>.json`，截图放 `docs/reports/screenshots/`。

---

## 1. 当前基线（与本计划相关）

- 四端导航与工作区切换集中在 [portals.ts](../apps/web/lib/portals.ts) 与 [portal-shell.tsx](../apps/web/components/portal-shell.tsx)。
- 当前导航是静态配置：`content_editor` 仍会看到机构运营入口；教师端移动端底部导航没有班级和作业。
- 教师端首页 [teacher/page.tsx](../apps/web/app/teacher/page.tsx) 约 971 行，同时承担班级、学生邀请、教师分配、作业创建、发布、批改。
- 学员作业详情内嵌在 [assignments/page.tsx](../apps/web/app/assignments/page.tsx)，没有 `/assignments/[id]` 深链。
- 内容库详情内嵌在 [internal/content/page.tsx](../apps/web/app/internal/content/page.tsx)，没有 `/internal/content/[id]` 深链。
- 机构班级列表拿到的是总览数据，创建后提示“到教师工作台邀请学生、分配教师”，见 [admin/classes/page.tsx](../apps/web/app/admin/classes/page.tsx)。
- 项目没有 `app/loading.tsx`、`app/error.tsx`、`app/not-found.tsx`、`/403`。
- 家长周报页 [parent/reports/page.tsx](../apps/web/app/parent/reports/page.tsx) 已支持多孩子，但当前孩子与周次没有写入 URL。
- 学情页 `/progress` 与周报页 `/report` 分别实现，导航同时暴露两个入口。

---

## 2. 目标路由与访问矩阵

### 2.1 新增与调整路由

| 路由 | 所属端 | 允许角色 | 类型 | 批次 |
|---|---|---|---|---|
| `/403` | 公共 | 已登录 | 新增 | A |
| `/teacher/classes` | 教师端 | owner/admin/teacher/assistant | 新增 | B |
| `/teacher/assignments` | 教师端 | owner/admin/teacher/assistant | 新增 | B |
| `/teacher/assignments/new` | 教师端 | owner/admin/teacher/assistant | 新增 | B |
| `/teacher/assignments/[id]` | 教师端 | 任教班级教师/机构管理员 | 新增 | B |
| `/assignments/[id]` | 学员端 | 学生本人 | 新增 | B |
| `/parent/children` | 家长端 | 已授权家长 | 新增 | C |
| `/internal/content/[id]` | 内容运营 | owner/admin/content_editor | 新增 | D |
| `/admin/classes/[id]` | 机构端 | owner/admin | 新增 | D |
| `/admin/entitlements` | 机构端 | owner/admin | 新增 | D |
| `/ai` | 学员端 | 已登录 | 新增 | D |
| `/settings` | 公共 | 已登录 | 新增 | E |
| `/settings/privacy` | 公共 | 已登录 | 新增 | E |
| `/progress`、`/report` | 学员端 | 学生本人 | 调整入口与共用组件 | C |
| `/parent/reports` | 家长端 | 已授权家长 | 增加 URL 查询参数 | C |
| `/admin/*` 机构运营页 | 机构端 | owner/admin | 增加服务端硬守卫 | D |

### 2.2 导航原则

- 导航由“端 + 角色 + 机构类型”决定，不在页面里重复判权。
- 机构运营与内容运营是两个任务域：`content_editor` 默认只看到内容教研入口；owner/admin 两者都可见。
- 移动端底部导航固定为 4–5 个任务入口，通知、申诉、系统状态移动到顶栏或“我的”。
- 共享页面（通知、申诉、状态、设置）不占主业务底部导航。

---

## 3. 批次 A（P0）：权限导航、路由守卫、异常页

### A-1 导航权限模型

**状态：完成**

**目标**：导航项与分区支持访问元数据；`content_editor` 不再看到机构运营入口；底部导航可显式配置。

**涉及文件**

- `apps/web/lib/portals.ts`
- `apps/web/components/portal-shell.tsx`
- `apps/web/test/portal-nav.test.ts`（新增）

**实施步骤**

1. 在 `lib/portals.ts` 增加：

   ```ts
   type NavAccess = {
     roles?: string[];
     orgTypes?: string[];
   };
   ```

   `PortalNavItem` 与 `PortalNavSection` 增加可选 `access`。
2. 给机构端分区配置访问元数据：
   - “机构运营”：`roles: ["owner", "admin"]`
   - “内容教研”：`roles: ["owner", "admin", "content_editor"]`
   - “治理”：`roles: ["owner", "admin", "content_editor"]`
3. 增加纯函数：
   - `filterPortalSections(portal, ctx)`
   - `resolveMobileNav(portal, ctx)`
   其中 `ctx = { role, orgType, hasGuardian }`。
4. 给 `PortalMeta` 增加 `mobileNav: string[]`：
   - 学员端：`/student`、`/diagnosis`、`/practice`、`/mistakes`、`/progress`
   - 教师端：`/teacher`、`/teacher/classes`、`/teacher/assignments`、`/teacher/prepare`、`/notifications`
   - 机构端：`/admin`、`/admin/classes`、`/admin/members`、`/admin/ai-usage`、`/admin/audit`
   - 家长端：`/parent`、`/parent/reports`、`/parent/children`、`/notifications`
5. `PortalShell` 改用过滤后的 sections；底部导航不再用“前 4 个非首页入口”推导，改用 `resolveMobileNav`。
6. 共享页面 `notifications`、`appeals`、`status` 从底部导航候选中排除。
7. 新增 `apps/web/test/portal-nav.test.ts`，至少覆盖：
   - `content_editor` 过滤后不包含 `/admin/members`，但仍包含 `/internal/content`。
   - `teacher` 过滤后不包含机构端分区。
   - `owner` 过滤后包含机构运营与内容教研。
   - 底部导航最多 5 项，且包含当前端首页。

**验收**

```bash
pnpm vitest run apps/web/test/portal-nav.test.ts
pnpm --filter @k12/web typecheck
```

手动检查：用 `content_editor` 账号登录，侧栏只出现内容教研与治理；用 owner 登录，机构运营和内容教研都出现。

**风险与回滚**

- 本任务只改导航展示，不改 API 权限；即使过滤有误，后端仍会拒绝越权操作。
- 若 `mobileNav` 指向尚未创建的页面（B/C 批次），先保留旧导航项，等对应页面完成后再切换。

---

### A-2 服务端路由守卫

**状态：完成**

**目标**：直接访问无权页面时，不再渲染出完整页面后才由 API 报错，统一跳到 `/403` 或 `/login`。

**涉及文件**

- `apps/web/lib/portal-access.ts`（新增）
- `apps/web/app/teacher/layout.tsx`（新增）
- `apps/web/app/admin/layout.tsx`（新增）
- `apps/web/app/internal/layout.tsx`（新增）
- `apps/web/app/403/page.tsx`（新增）
- `apps/web/components/portal-shell.tsx`（`BARE_PREFIXES` 增加 `/403`）

**实施步骤**

1. `lib/portal-access.ts` 提供：

   ```ts
   export async function requirePortalAccess(
     portal: "teacher" | "admin" | "internal",
   ): Promise<{ session: AuthSession; workspace: Workspace }>
   ```

   逻辑：
   - `getSession()` 为空 → `redirect("/login")`。
   - `listWorkspaces(session.userId)` 找到 `activeOrgId` 对应工作区。
   - teacher 使用 `canEnterTeacher`；admin/internal 使用 `canEnterAdmin`。
   - internal 额外要求 `role` 属于 `owner/admin/content_editor`。
   - 不通过时 `redirect("/403")`。
2. 新增 `app/teacher/layout.tsx`、`app/admin/layout.tsx`、`app/internal/layout.tsx`，只做守卫并返回 `children`。
3. 新增 `/403` 页面：
   - 说明“当前工作区无权访问此页面”。
   - 提供“回到我的工作台”“切换工作区”链接。
   - 不依赖 `PortalShell`，避免再次请求 `/api/me` 造成循环。
4. `PortalShell` 的 `BARE_PREFIXES` 加入 `/403`。

**验收**

```bash
pnpm --filter @k12/web typecheck
```

手动检查：

- 未登录访问 `/teacher`、`/admin` → `/login`。
- 个人空间学员访问 `/teacher`、`/admin` → `/403`。
- 机构教师访问 `/teacher` → 200；访问 `/admin` → `/403`。
- 机构 owner 访问 `/admin`、`/internal/content` → 200。

**风险与回滚**

- 守卫使用 `redirect()`，不要在 layout 中抛普通 `Error`，否则会落到错误页而不是 403。
- 本批次只做端级守卫；`content_editor` 直接访问 `/admin/members` 的硬拦截在 D-2 完成。

---

### A-3 全局异常与加载页

**状态：完成**

**目标**：任意路由出现加载、错误、404 时都有统一页面，不再白屏。

**涉及文件**

- `apps/web/app/loading.tsx`（新增）
- `apps/web/app/error.tsx`（新增）
- `apps/web/app/global-error.tsx`（新增，可选）
- `apps/web/app/not-found.tsx`（新增）
- `apps/web/app/teacher/loading.tsx`（新增）
- `apps/web/app/admin/loading.tsx`（新增）
- `apps/web/app/internal/loading.tsx`（新增）
- `apps/web/app/parent/loading.tsx`（新增）

**实施步骤**

1. `app/loading.tsx` 复用 `components/states.tsx` 的 `LoadingState`，默认展示 5 行骨架。
2. `app/error.tsx` 使用 `"use client"`：
   - 展示“页面加载失败”。
   - 提供 `reset()` 重试按钮和返回工作台链接。
   - 开发环境展示 digest，生产环境不展示堆栈。
3. `app/not-found.tsx` 展示 404 文案、返回工作台链接和“去诊断/去班级”等当前可用入口。
4. 四个端的 `loading.tsx` 用对应的骨架行数：
   - 教师端 5 行（列表 + 指标）。
   - 机构端 4 行。
   - 内容运营 4 行。
   - 家长端 3 行。
5. `global-error.tsx` 仅作为根布局崩溃兜底，内容保持最小。

**验收**

```bash
pnpm --filter @k12/web build
```

手动检查：

- 访问不存在的 URL，显示自定义 404。
- 在开发环境临时让某个页面抛错，确认 error 页可重试。
- 慢网下进入教师端、机构端，先看到骨架屏而不是空白。

---

### A-4 页面守卫 E2E

**状态：完成**

**目标**：把 A-2 的行为固化为可重复执行的证据。

**涉及文件**

- `scripts/page-plan-e2e.mjs`（新增）
- `package.json`（新增 `e2e:page-plan`）

**实施步骤**

1. 复用 `scripts/teacher-e2e.mjs` 的 OTP 登录与请求封装。
2. 新增检查：
   - 未登录访问 `/teacher`，最终落到 `/login`。
   - 个人空间用户访问 `/teacher`、`/admin`，最终落到 `/403`。
   - `/403` 返回 200。
   - `/definitely-not-a-page` 返回 404，且页面包含自定义 404 文案。
3. 将 `{ name, ok, detail }` 汇总写入 `docs/reports/page-plan-batch-a.json`。
4. 在根 `package.json` 增加 `"e2e:page-plan": "node scripts/page-plan-e2e.mjs"`。

**验收**

```bash
node scripts/page-plan-e2e.mjs
```

输出所有检查 `PASS`，并生成 `docs/reports/page-plan-batch-a.json`。

---

## 4. 批次 B（P0）：作业深链与教师端路由拆分

### B-1 学员作业详情页

**状态：完成**

**目标**：作业从“列表内嵌详情”改为 `/assignments/[id]`，通知、首页待办、教师提醒都能直达。

**涉及文件**

- `apps/web/app/assignments/[id]/page.tsx`（新增）
- `apps/web/components/assignment-workspace.tsx`（新增，承载作答与提交）
- `apps/web/app/assignments/page.tsx`（改造为纯列表）
- `apps/web/app/student/page.tsx`（今日任务改为链接）
- `scripts/page-plan-e2e.mjs`（追加深链检查）

**实施步骤**

1. 把 [assignments/page.tsx](../apps/web/app/assignments/page.tsx) 中的详情加载、作答、提交逻辑抽到 `components/assignment-workspace.tsx`。
2. 新页面 `/assignments/[id]`：
   - `useParams` 读取 id。
   - 请求 `/api/assignments/${id}`。
   - 已提交显示成绩、评语和题目列表；未提交显示作答区。
   - 提交调用 `/api/assignments/${id}/submit`，成功后重新加载。
   - 403/404 分别展示对应状态。
3. `/assignments` 列表：
   - 删除详情 state、`openAssignment`、`submit`、`QuestionBlock`。
   - 每行改为 `Link href={/assignments/${id}}`。
   - 保留状态、题数、分数、截止时间。
4. 学员首页“今日任务”列表项改为链接到 `/assignments/[id]`。
5. 如果通知 payload 含 `assignmentId`，在通知列表增加跳转；没有则跳过。

**验收**

- 直接访问 `/assignments/{id}` 刷新不丢失上下文。
- 提交后列表状态同步更新。
- 已提交作业再次打开显示结果而不是作答区。
- 现有 `assignment-grading-security.test.ts` 仍通过。

---

### B-2 教师作业列表 API

**状态：完成**

**目标**：教师端有跨班级作业列表数据源，不再依赖逐个班级请求。

**涉及文件**

- `apps/web/lib/assignment-service.ts`（新增类型与函数）
- `apps/web/app/api/teacher/assignments/route.ts`（新增）
- `apps/web/test/teacher-assignment-list.test.ts`（新增）

**实施步骤**

1. 在 `assignment-service.ts` 增加：

   ```ts
   export type TeacherAssignmentView = AssignmentView & {
     questionCount: number;
     submissionCount: number;
     pendingGrading: number;
   };
   ```

2. 新增 `listTeacherAssignments(tx, ctx, filters)`：
   - owner/admin：返回本机构全部作业。
   - teacher/assistant：只返回 `classMembers` 中本人任教的班级作业。
   - 其他角色：403。
   - 支持 `status`、`classId` 过滤。
   - 统计提交数、待批改数。
3. 新增 `GET /api/teacher/assignments`，使用 `withSessionTenant`。
4. 测试覆盖：
   - 教师只看到自己班级的作业。
   - 管理员看到全机构作业。
   - 学生访问返回 403。
   - 跨机构作业不可见。

**验收**

```bash
pnpm vitest run apps/web/test/teacher-assignment-list.test.ts
```

---

### B-3 教师班级与作业页面

**状态：完成**

**目标**：把教师端核心流程拆成可深链页面，并保留现有能力。

**涉及文件**

- `apps/web/app/teacher/classes/page.tsx`（新增）
- `apps/web/app/teacher/classes/[id]/page.tsx`（改造：增加学生、教师、作业入口）
- `apps/web/app/teacher/assignments/page.tsx`（新增）
- `apps/web/app/teacher/assignments/new/page.tsx`（新增）
- `apps/web/app/teacher/assignments/[id]/page.tsx`（新增）

**实施步骤**

1. `/teacher/classes`：
   - 请求 `/api/classes`。
   - 展示班级名称、年级、学科、学生数、教师数、作业数。
   - 提供创建班级表单，调用 `POST /api/classes`。
   - 行链接到 `/teacher/classes/[id]`。
2. `/teacher/classes/[id]`：
   - 保留现有热力图、共性错题、学生详情入口。
   - 增加“学生管理”区块：邀请学生、重新激活、展示一次性激活码。
   - 增加“教师管理”区块：按邮箱添加教师。
   - 增加“作业”区块：链接到 `/teacher/assignments?classId=[id]` 和 `/teacher/assignments/new?classId=[id]`。
   - 区块使用锚点 `#students`、`#teachers`、`#assignments`，便于从工作台直达。
3. `/teacher/assignments`：
   - 请求 `/api/teacher/assignments`。
   - 支持按班级、状态筛选。
   - 展示题数、提交数、待批改数、截止时间。
   - 行链接到 `/teacher/assignments/[id]`；“新建作业”链接到 `/teacher/assignments/new`。
4. `/teacher/assignments/new`：
   - 读取查询参数 `classId` 预选班级。
   - 请求 `/api/classes` 与 `/api/knowledge-points`。
   - 提交到 `POST /api/assignments`，成功跳转详情页。
5. `/teacher/assignments/[id]`：
   - 请求 `/api/assignments/[id]`，教师视角会返回 `submissions`。
   - 草稿状态显示“发布”按钮，调用 `POST /api/assignments/[id]/publish`。
   - 提交列表展示学生、状态、分数、提交时间。
   - 批改表单调用 `POST /api/submissions/[id]/grade`，提交分数与评语。
6. 每个新页面补齐 loading、空态、错误重试和返回链接。

**验收**

- 教师在 `/teacher/assignments/new` 创建作业 → 详情页发布 → 学生提交 → 教师批改，全流程可完成。
- 直接访问任一详情页刷新可用。
- `390 / 768 / 1440` 三档无横向溢出。

---

### B-4 教师工作台瘦身

**状态：完成**

**目标**：教师首页只保留概览与待办，班级、作业、批改逻辑迁出，降低单页复杂度。

**涉及文件**

- `apps/web/app/teacher/page.tsx`

**实施步骤**

1. 保留：
   - 欢迎区与统计指标。
   - 任教班级卡片。
   - 待批改、待发布、最近作业摘要。
   - 个人空间用户创建机构的引导。
2. 移除并迁移：
   - 创建班级表单 → `/teacher/classes`。
   - 邀请学生、重新激活、添加教师 → `/teacher/classes/[id]`。
   - 创建作业、发布、批改 → `/teacher/assignments/*`。
3. 在首页增加明确入口：
   - “全部班级” → `/teacher/classes`
   - “全部作业” → `/teacher/assignments`
   - “布置作业” → `/teacher/assignments/new`
4. 目标：`teacher/page.tsx` 降到 350 行以内，且不保留重复表单逻辑。

**验收**

```bash
pnpm e2e:teacher
```

现有教师端 E2E 更新到新路由后全部通过；首页不再出现重复的创建/邀请/批改表单。

---

### B-5 教师端导航更新

**状态：完成**

**目标**：班级、作业进入教师端主入口和移动端底部导航。

**涉及文件**

- `apps/web/lib/portals.ts`
- `apps/web/test/portal-nav.test.ts`

**实施步骤**

1. 教师端“教学”分区增加：
   - `/teacher/classes`：班级
   - `/teacher/assignments`：作业
2. 移动端底部导航按 B 批次页面更新为：工作台、班级、作业、AI 备课、通知。
3. 把“内容申诉”从移动端底部导航移除，保留在桌面侧栏或“治理”二级入口。
4. 更新导航单测，确认教师端底部导航包含 `/teacher/classes` 与 `/teacher/assignments`。

**验收**

```bash
pnpm vitest run apps/web/test/portal-nav.test.ts
```

---

## 5. 批次 C（P0/P1）：学情与报告入口、家长深链

### C-1 学情与报告共用入口

**状态：完成**

**目标**：导航只保留一个“学情与报告”入口，两个页面共用页签与返回路径。

**涉及文件**

- `apps/web/components/learning-report-tabs.tsx`（新增）
- `apps/web/app/progress/page.tsx`
- `apps/web/app/report/page.tsx`
- `apps/web/lib/portals.ts`

**实施步骤**

1. 新增页签组件：
   - “学情概览” → `/progress`
   - “每周报告” → `/report`
   - 根据当前路径设置激活态。
2. `/progress` 与 `/report` 顶部都渲染页签；保留各自现有数据与图表，不合并 API。
3. 学员端导航：
   - 移除单独的“每周报告”入口。
   - 保留“学情”入口，文案改为“学情与报告”，指向 `/progress`。
4. 学员首页“查看报告”继续指向 `/report`，不受导航合并影响。
5. 检查所有旧链接仍可访问，不做路由改名。

**验收**

- 两个页面互相可切换，刷新保持当前页。
- 导航只有一个报告入口。
- 旧链接 `/report` 仍返回 200。

---

### C-2 家长周报深链

**状态：完成**

**目标**：家长周报的孩子与周次可写入 URL，支持从通知、家长首页直达某孩子某周。

**涉及文件**

- `apps/web/app/parent/reports/page.tsx`
- `apps/web/app/parent/page.tsx`

**实施步骤**

1. 读取查询参数 `studentId` 与 `weekStart`。
2. `weekStart` 传入 `/api/parent/students/[id]/weekly?weekStart=YYYY-MM-DD`。
3. 选择一个孩子或切换周次时，用 `router.replace` 同步 URL，不新增历史堆栈。
4. 家长首页每个孩子卡片增加“查看周报”链接，带 `studentId`。
5. 如果 `useSearchParams` 触发 CSR bailout，按 Next 15 要求给页面主体包 `<Suspense>`；仍不通过时改用 `window.location.search` + `router.replace`。

**验收**

- 直接访问 `/parent/reports?studentId=...&weekStart=...` 打开对应孩子与周次。
- 刷新后选择不丢失。
- 未授权孩子仍返回 404，不泄露姓名。

---

### C-3 家长孩子管理页

**状态：完成**

**目标**：家长端有独立的“孩子与授权”页面，不再只能从报告页看到授权信息。

**涉及文件**

- `apps/web/app/parent/children/page.tsx`（新增）
- `apps/web/lib/portals.ts`
- `apps/web/test/portal-nav.test.ts`

**实施步骤**

1. 请求 `/api/parent/students`。
2. 展示孩子姓名、关系、授权版本、授权时间、所属工作区。
3. 每个孩子提供“查看周报”链接，带 `studentId`。
4. 增加空态：说明需要孩子先在“家长授权”中发起邀请。
5. 家长端导航增加“孩子管理”入口。
6. 本批次不增加家长侧撤回按钮；现有撤回 API 以学生上下文为主，避免误开放权限。

**验收**

- 家长端出现“孩子管理”入口。
- 无授权孩子时显示空态，不报错。
- 点击孩子进入对应周报。

---

## 6. 批次 D（P1）：内容运营、机构详情、AI 落地页

### D-1 内容详情页

**状态：完成**

**目标**：内容库从“列表内嵌详情”改为 `/internal/content/[id]`，版本、审核记录、发布动作可深链。

**涉及文件**

- `apps/web/app/internal/content/[id]/page.tsx`（新增）
- `apps/web/components/content-detail.tsx`（新增）
- `apps/web/app/internal/content/page.tsx`（改造为列表）
- `scripts/content-e2e.mjs`（更新）

**实施步骤**

1. 把 [internal/content/page.tsx](../apps/web/app/internal/content/page.tsx) 的详情渲染与动作抽到 `components/content-detail.tsx`：
   - 基本信息
   - 版本列表
   - 审核记录
   - 提交审核、发布、下架、许可状态、创建新版本
2. `/internal/content` 列表只保留筛选、创建入口和行链接。
3. `/internal/content/[id]` 加载 `/api/content/${id}`，执行动作后重新加载。
4. 增加返回内容库、查看预览、查看版本锚点。
5. 更新 `content-e2e`，覆盖“列表 → 详情 → 提交审核 → 发布 → 下架”。

**验收**

```bash
pnpm e2e:content
```

内容列表不再出现内嵌详情；详情页刷新后仍是同一内容。

---

### D-2 内容运营与机构运营硬隔离

**状态：完成**

**目标**：`content_editor` 不再能直接通过 URL 进入机构运营页面；机构运营页面有服务端角色守卫。

**涉及文件**

- `apps/web/app/admin/(ops)/layout.tsx`（新增）
- `apps/web/app/admin/classes/`、`members/`、`ai-usage/`、`exports/`、`lifecycle/`、`audit/`、`license/`、`jobs/`（移动到 `(ops)` 下，URL 不变）
- `apps/web/app/admin/page.tsx`（改为服务端包装）
- `apps/web/app/admin/admin-overview.tsx`（从当前页面抽出客户端组件）
- `apps/web/app/internal/layout.tsx`
- `apps/web/lib/portals.ts`

**实施步骤**

1. 将机构运营八个目录移动到 `app/admin/(ops)/` 下，URL 保持 `/admin/classes` 等不变。
2. 新增 `app/admin/(ops)/layout.tsx`：
   - 要求 `role` 为 `owner` 或 `admin`。
   - 不通过时 `redirect("/403")`。
3. `app/admin/page.tsx` 改为服务端组件：
   - 读取会话。
   - `content_editor` 重定向到 `/internal/content`。
   - owner/admin 渲染 `admin-overview.tsx`。
4. 保留 `app/admin/layout.tsx` 的 `canEnterAdmin` 守卫，确保 content_editor 能进入 `/admin` 后被首页重定向，而不是直接 403。
5. `internal/layout.tsx` 要求 `owner/admin/content_editor`。
6. 导航过滤在 A-1 已生效；本任务只补硬守卫。

**验收**

- 移动后所有 `/admin/*` URL 仍返回 200（owner）。
- `content_editor` 访问 `/admin/members` → `/403`。
- `content_editor` 访问 `/admin` → 重定向 `/internal/content`。
- owner 访问 `/internal/content` → 200。

---

### D-3 机构班级详情与权益配额页

**状态：完成**

**目标**：机构管理员可以在机构端完成班级花名册/教师管理；权益配额从概览页拆出。

**涉及文件**

- `apps/web/lib/admin-class-service.ts`
- `apps/web/app/api/admin/classes/[id]/route.ts`（新增）
- `apps/web/app/admin/(ops)/classes/[id]/page.tsx`（新增）
- `apps/web/app/admin/(ops)/classes/page.tsx`（增加行链接）
- `apps/web/app/admin/(ops)/entitlements/page.tsx`（新增）
- `apps/web/app/admin/(ops)/page.tsx` 或 `admin-overview.tsx`（概览移除配额编辑）
- `apps/web/lib/portals.ts`
- `apps/web/test/admin-classes.test.ts`

**实施步骤**

1. `admin-class-service.ts` 新增 `getAdminClassDetail(tx, ctx, classId)`：
   - 仅 owner/admin。
   - 返回班级信息、教师列表、学生列表、作业数。
   - 不返回掌握度、作答、错题等学习数据。
2. 新增 `GET /api/admin/classes/[id]`。
3. 新增 `/admin/classes/[id]`：
   - 展示花名册、任课教师、班级码、作业数。
   - 复用现有 `POST /api/classes/[id]/teachers` 添加教师。
   - 复用现有 `POST /api/classes/[id]/students` 邀请学生，一次性展示激活码。
   - 不展示学生掌握度或个人空间数据。
4. 机构班级列表行链接到详情页。
5. 新增 `/admin/entitlements`：
   - GET `/api/admin/entitlements`。
   - 展示配额、已用、剩余、周期。
   - POST 授予/调整配额。
   - 概览页只保留摘要和链接，不再内嵌配额编辑表单。
6. 机构端导航增加“权益与配额”。
7. 测试补充：
   - 管理员可读班级详情。
   - 教师/学生读详情返回 403。
   - 跨机构班级返回 404。
   - 详情不包含掌握度字段。

**验收**

```bash
pnpm vitest run apps/web/test/admin-classes.test.ts
```

---

### D-4 AI 学习落地页

**状态：完成**

**目标**：导航不再直接跳转 SSO 接口；先展示 AI 学习空间状态、剩余额度和失败提示。

**涉及文件**

- `apps/web/app/ai/page.tsx`（新增）
- `apps/web/app/api/deeptutor/status/route.ts`（新增）
- `apps/web/lib/portals.ts`

**实施步骤**

1. 新增 `GET /api/deeptutor/status`：
   - 返回 `{ configured: boolean }`。
   - 不返回 key、URL 或其他敏感配置。
2. 新增 `/ai`：
   - 请求 `/api/entitlements`，展示 `ai_tutor` 剩余额度。
   - 请求 `/api/deeptutor/status`，未配置时显示说明和返回学习首页按钮。
   - 已配置时展示“进入 AI 学习空间”按钮，链接 `/api/deeptutor/sso`。
   - 说明票据有效期短、打开失败可重试。
3. 学员端导航“AI 学习空间”从 `/api/deeptutor/sso` 改为 `/ai`，去掉 `external: true`，保留 `badge: "ai"`。
4. `portalByPath` 增加 `/ai` 前缀。

**验收**

- 点击导航进入 `/ai`，不直接离开主站。
- 未配置 DeepTutor 时页面显示 503 解释，不白屏。
- 配置正常时按钮跳转 SSO。

---

## 7. 批次 E（P1）：账号与设置（只做现有能力可支撑的部分）

### E-1 设置中心

**状态：完成**（2026-11-27 增强：个人资料编辑与通知偏好）

**目标**：提供统一的账号、工作区、授权与数据入口；个人资料与通知偏好已接入后端能力。

**涉及文件**

- `apps/web/app/settings/page.tsx`（新增）
- `apps/web/app/settings/privacy/page.tsx`（新增）
- `apps/web/lib/portals.ts`
- `apps/web/components/portal-shell.tsx`（顶栏用户区增加设置链接）

**实施步骤**

1. `/settings`：
   - 请求 `/api/me`，展示姓名、邮箱/手机号、当前角色、当前工作区。
   - 展示全部工作区与当前工作区标记。
   - 展示权益摘要（`/api/entitlements`）。
   - 链接到 `/settings/privacy`、`/guardian`（学生）、`/parent/reports`（家长）。
2. `/settings/privacy`：
   - 学生：请求 `/api/guardian/links`，展示监护人、关系、授权版本、授权/撤回时间。
   - 家长：请求 `/api/parent/students`，展示已授权孩子与同意版本。
   - 提供“导出学习数据”入口（家长使用现有导出 API）。
   - 不提供自助删除账号、通知偏好编辑（见第 10 节）。
3. 四个端导航增加“账号与设置”入口，放在“成长/消息/治理”分区；共享页面不重复实现。
4. `portalByPath` 对 `/settings` 返回 `null`，保持当前工作台外观。

**验收**

- 学员、家长、教师、机构管理员都能打开 `/settings`。
- 学员能看到监护人授权记录；家长能看到孩子授权记录。
- 页面不展示其他用户的数据；跨工作区数据不混入。

---

## 8. 批次 F（P2）：面包屑与文档收口

### F-1 详情页面包屑与返回路径

**状态：完成**

**目标**：深层页面都有明确返回路径，不依赖浏览器后退。

**涉及文件**

- `apps/web/components/page-header.tsx`
- 批次 B/C/D 新增的详情页

**实施步骤**

1. `PageHeader` 增加可选 `backHref`、`backLabel`，渲染为顶部返回链接。
2. 应用：
   - `/teacher/classes/[id]` → 返回 `/teacher/classes`
   - `/teacher/assignments/[id]` → 返回 `/teacher/assignments`
   - `/assignments/[id]` → 返回 `/assignments`
   - `/internal/content/[id]` → 返回 `/internal/content`
   - `/admin/classes/[id]` → 返回 `/admin/classes`
3. 不在本批次做全站面包屑组件，避免过度设计。

**验收**

- 每个详情页都有可见返回链接。
- 从列表进入详情再返回，列表筛选条件不丢失（依赖 C-2 的 URL 参数策略）。

---

### F-2 页面清单文档同步

**状态：完成**

**目标**：文档中的信息架构与实现一致。

**涉及文件**

- `docs/DEVELOPMENT-PLAN.md` 第 11.1 节
- 本文件第 2 节访问矩阵

**实施步骤**

1. 按实际路由更新第 11.1 节四端一级导航与二级页面。
2. 补充“内容运营”独立任务域的说明。
3. 本文件访问矩阵勾选完成状态，记录每个任务的实际文件路径。
4. 不删除历史里程碑说明，只更新页面清单与导航。

**验收**

- 文档中的路由均能在 `apps/web/app` 找到。
- 文档不再把“我的/设置”写成已存在但实际缺失。
- 新增路由全部有访问角色与入口说明。

---

## 9. 每批 Gate

每个批次完成后执行：

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter @k12/web build
```

按批次追加：

| 批次 | 追加命令 | 证据 |
|---|---|---|
| A | `node scripts/page-plan-e2e.mjs` | `docs/reports/page-plan-batch-a.json` |
| B | `pnpm e2e:teacher` + `node scripts/page-plan-e2e.mjs` | `docs/reports/page-plan-batch-b.json` |
| C | 手动三档视口 + 现有 E2E | 截图目录 |
| D | `pnpm e2e:content` + `pnpm vitest run apps/web/test/admin-classes.test.ts` | `docs/reports/page-plan-batch-d.json` |
| E | 手动四角色访问 | 截图目录 |

补充规则：

- 本计划不涉及数据库迁移，不需要重跑 `gate0:smoke`。
- 若执行过程中新增了表、RLS 策略或迁移，必须追加 `pnpm gate0:smoke` 并补充跨租户测试。
- 所有 E2E 需在 `BASE_URL=http://localhost:3000` 下可重复执行。

---

## 10. 风险、回滚与暂不做

### 10.1 风险与回滚

| 风险 | 处理 |
|---|---|
| 路由守卫造成重定向循环 | `/login`、`/403` 保持 bare；守卫中先判空会话再判角色 |
| 移动机构端页面到 `(ops)` 导致导入路径断裂 | 全部使用 `@/` 别名；移动后跑 build 与全量路由访问 |
| 教师首页拆分丢失流程 | 先建新页面并跑通流程，再删除旧代码；保留 `e2e:teacher` |
| 作业详情深链泄露他人提交 | 继续使用现有 `getAssignmentDetail` 与 RLS；补 403/404 测试 |
| 家长周报查询参数被伪造 | 仍由 `requireAuthorizedStudent` 校验授权与工作区 |
| 内容详情动作权限变化 | 继续调用现有 `/api/content/*`，不在前端自行判权 |
| URL 改名导致外部书签失效 | 本计划不做全量改名；如后续需要，旧路由保留 redirect |

### 10.2 暂不做（需后端或产品决策）

- 修改邮箱、密码管理：当前没有对应自助 API（姓名与手机号已支持在设置中心修改）。
- 通知偏好的邮件/短信渠道：当前只控制站内通知投递，邮件与短信渠道仍未接入偏好。
- 自助注销账号/自助数据删除：现有删除能力是机构管理员删除成员，不能直接复用为自助删除。
- 支付/订阅页面：按现有里程碑，M1–M3 只展示说明，不实现支付入口。
- 全站搜索、命令面板：先完成核心闭环后再评估。
- 诊断路由 `/diagnosis/[id]` 改名为 `/diagnosis/reports/[id]`：收益低于改动风险，暂缓；仅在报告页补充明确标题与返回链接。

---

## 11. 建议执行顺序

```text
A-1 导航权限模型
  ↓
A-3 异常页（可与 A-1 并行）
  ↓
A-2 服务端守卫
  ↓
A-4 守卫 E2E
  ↓
B-1 学员作业详情
  ↓
B-2 教师作业列表 API
  ↓
B-3 教师班级/作业页面
  ↓
B-4 教师工作台瘦身
  ↓
B-5 教师导航
  ↓
C-1 学情与报告入口
  ↓
C-2 家长周报深链
  ↓
C-3 家长孩子管理
  ↓
D-1 内容详情页
  ↓
D-2 内容/机构硬隔离
  ↓
D-3 机构班级详情与权益页
  ↓
D-4 AI 学习落地页
  ↓
E-1 设置中心
  ↓
F-1 面包屑
  ↓
F-2 文档同步
```

第一批只做 A + B-1/B-2，先把“进得去、回得来、权限对”跑通，再继续教师端拆分和内容运营。

---

## 12. 任务状态表

| 任务 | 状态 | 完成证据 |
|---|---|---|
| A-1 导航权限模型 | 完成 | 已验收 |
| A-2 服务端路由守卫 | 完成 | 已验收 |
| A-3 全局异常与加载页 | 完成 | 已验收 |
| A-4 页面守卫 E2E | 完成 | 已验收 |
| B-1 学员作业详情页 | 完成 | 已验收 |
| B-2 教师作业列表 API | 完成 | 已验收 |
| B-3 教师班级与作业页面 | 完成 | 已验收 |
| B-4 教师工作台瘦身 | 完成 | 已验收 |
| B-5 教师端导航更新 | 完成 | 已验收 |
| C-1 学情与报告共用入口 | 完成 | 已验收 |
| C-2 家长周报深链 | 完成 | 已验收 |
| C-3 家长孩子管理页 | 完成 | 已验收 |
| D-1 内容详情页 | 完成 | 已验收 |
| D-2 内容/机构硬隔离 | 完成 | 已验收 |
| D-3 机构班级详情与权益页 | 完成 | 已验收 |
| D-4 AI 学习落地页 | 完成 | 已验收 |
| E-1 设置中心 | 完成 | 已验收 |
| F-1 面包屑与返回路径 | 完成 | 已验收 |
| F-2 页面清单文档同步 | 完成 | 已验收 |
