# K12 项目剩余开发计划（R0–R6）

| 项目 | 内容 |
|---|---|
| 文档定位 | 在 M0–M4 与 DeepTutor P1–P5 已具备代码与验收报告的基础上，收口多学科、教材库、教师工作台、通知/异步、外部服务生产化与运营能力 |
| 依据 | [WORK-PLAN.md](./WORK-PLAN.md)、[FEATURE-PLAN.md](./FEATURE-PLAN.md)、[DEEPTUTOR-INTEGRATION.md](./DEEPTUTOR-INTEGRATION.md)、[TODO-M3-3-M5.md](./TODO-M3-3-M5.md)、当前代码与 `docs/reports/` 报告 |
| 当前基线 | 2026-11-22；65 张表（含未提交教材表）；10 学科题库 5000 题；数学个人诊断闭环已验证 |
| 优先级 | P0 必须 / P1 应该 / P2 可选 / N/A 不适用 |
| 执行原则 | 先收口再扩展；先数据正确再体验；先规则再 AI；每个任务必须有验收命令或证据文件 |
| 状态 | 生效中；每完成一个任务更新第 16 节 |

> 本文件只回答“还剩什么、按什么顺序做、做到什么程度算完成”。表结构、接口、算法细节以 [DEVELOPMENT-PLAN.md](./DEVELOPMENT-PLAN.md) 为准。

---

## 0. 使用方式

### 0.1 状态标记

`待开始` / `进行中` / `完成` / `不适用`

### 0.2 完成定义（DoD）

一个任务只有同时满足以下条件才算完成：

1. 代码已提交，`pnpm typecheck` 与 `pnpm lint` 通过。
2. 有对应单元/集成/E2E 测试，且测试通过。
3. 有验收命令输出或报告文件，路径写入本文件第 16 节。
4. 不引入跨租户泄漏、答案泄漏、未审核内容发布。
5. 相关文档或 ADR 已更新；涉及表结构时同步 RLS、跨租户测试与 `org_id` 索引。

### 0.3 证据命名

统一放在 `docs/reports/`，命名示例如下（按任务补充）：

```text
r0-baseline.json
r1-multi-subject-prerequisites.json
r1-multi-subject-standards.json
r1-multi-subject-e2e.json
r1-question-review.json
r1-subject-eval-<subject>.json
r2-textbook-content-<subject>.json
r2-textbook-reader.json
r2-textbook-rag.json
r2-ai-micro-lesson.json
r2-science-content-review.json
r3-teacher-analytics.json
r3-teacher-heatmap.json
r4-worker-queue.json
r4-mail-otp.json
r4-weekly-scheduler.json
r5-deeptutor-production.json
r5-s3-production.json
r5-openmaic-production.json
r5-livebook-content.json
r6-lifecycle-ui.json
r6-data-export.json
```

---

## 1. 当前基线与缺口

### 1.1 已可演示

- 注册、校准、判分、掌握度、诊断、补测、学习路径、周报。
- 内容版本、审核、发布、微课播放器、学习会话与可信时长。
- 家长邀请、授权、撤回、家长周报。
- 学号激活、班级、成员、作业发布、提交、批改。
- 教师台（班级/成员/作业/批改）、机构后台（权益/用量/成员）、审计页。
- 学校生命周期 API（升班/转班/教师交接）与演练脚本。
- 私有化安装、数据库备份/恢复、升级回滚。
- OpenMAIC 生成、轮询、retry、内容落库与审核；livebook iframe 安全链路。
- DeepTutor SSO、课程/题库/掌握度同步、学习事件双写、C 端权益、用户删除联动。

### 1.2 缺口总表

| 缺口 | 当前状态 | 对应任务 |
|---|---|---|
| 当前题库/教材改动未提交 | 已提交，工作区干净（2026-11-22） | R0-1 |
| 文档计数与状态过期 | WORK-PLAN 仍写 61 表；实际 65 表 | R0-2 |
| 5000 道新题直接发布，无逐题审核记录 | 已按策略 C 批量审核并记录审核人；练习门禁已收紧；逐题/抽检审核待 R1-5 | R0-3、R1-5 |
| 10 学科只有题库，没有先修边、课标映射 | 已导入 2012 条先修边（1279 hard / 733 soft）；物理/化学孤立点已清零；数学课标已确认，其余 9 科均有待审候选 | R1-1、R1-2 |
| 诊断补测硬编码数学 | 已按目标知识点学科取补测题，待多学科 E2E 验收 | R1-3 |
| 学习路径硬编码数学 | 已按目标知识点学科写入路径，待多学科 E2E 验收 | R1-3 |
| 多选题不进入练习 | 已加入 `AUTO_GRADABLE_TYPES` 与多选 UI，待判分/E2E 验证 | R1-4 |
| 分学科诊断规则与评测缺失 | 只有数学 20 案例与 `m1-diagnosis-eval.json` | R1-6 |
| 科学内容教研审核未完成 | M5-3 仍待内容与签字 | R2-6 |
| 错因库未接入诊断 | `misconceptions` 表存在但无 ETL/查询/证据规则 | R1-8 |
| 教材正文只有 1 本数学七上 dry-run | 206 个切片；无阅读器、无检索、无微课生成 | R2-1 ~ R2-4 |
| 教材-知识点映射未人工确认 | `kp_textbook_mappings.verified` 默认 false | R2-5 |
| AI 微课生成未开发 | 只有诊断解释 AI | R2-4 |
| 教师热力图/共性错题/备课未开发 | `/teacher` 只有班级与作业 | R3-1 ~ R3-5 |
| 无后台 worker，OpenMAIC 轮询靠请求触发 | `getGeneration` 时推进轮询 | R4-1 |
| OTP/家长邀请无邮件/短信投递 | OTP 只写日志并回显 devCode | R4-2 |
| 周报按需生成，无定时任务/推送 | `/api/reports/weekly` 请求时生成 | R4-3 |
| 无站内通知中心 | 无通知表与页面 | R4-4 |
| 无 Sentry/错误监控 | `SENTRY_DSN` 未使用 | R4-5 |
| 对象存储无备份 | 只有 `db-backup.sh` | R4-6 |
| DeepTutor 生产化未完成 | 补丁包需手工复制；无 outbox/JWT 失效 | R5-1 |
| S3 正式环境未确认 | 本机 s3rver 联调 | R5-2 |
| OpenMAIC 无生成 UI、无独立 worker | 只有素材页与 API/脚本 | R5-3、R4-1 |
| livebook 只有夹具测试 | 无正式内容包与独立 origin | R5-4 |
| 生命周期只有 API，无后台页面 | 只能调 API/脚本 | R6-1 |
| 无机构数据导出、班级/机构报表 | 只有个人周报 | R6-2、R6-3 |
| 支付/订单/退款/对账未开发 | 只有表，无代码 | R6-4（默认 N/A） |
| OCR、VoiceStudio、多语言、小程序 | 规划中明确不做 | R7 |

### 1.3 当前未提交改动

`git status` 的关键内容：

- 题库 ETL：`packages/db/src/etl/question-bank.ts`、`packages/db/data/question-bank-v1.0.xlsx`
- 教材目录/正文 ETL：`packages/db/src/etl/textbooks.ts`、`textbook-content.ts`、`packages/db/scripts/pdf_extract.py`
- 新表迁移：`infra/db/migrations/0009_textbook_catalog.sql`、`0010_textbook_content.sql`
- 题库练习目录：`apps/web/app/practice/page.tsx`
- 学科开关：`apps/web/lib/features.ts`、`.env.example`
- schema/RLS/gate0 计数更新

### 1.4 数据基线

| 数据 | 数量 |
|---|---|
| 数学知识点 | 870（七上 61） |
| 数学先修边 | 1,459（七上相关 102） |
| 数学题 | 3,621（七上 266 可自动判分） |
| 新题库 | 10 学科 / 5000 题 / 485 知识点；多选 629、判断 1,207、单选 2,357、填空 807 |
| 教材目录 | 2,011 份 PDF / 131.89 GB |
| 教材正文 | 1 本数学七上 dry-run：29 节 / 206 切片 / 24 个知识点映射 |
| livebook | 130 个知识点（物理 93 / 化学 37），题库、先修边、课标均为 0 |

---

## 2. 阶段总览

| 阶段 | 目标 | 优先级 | 依赖 | 退出条件 |
|---|---|---|---|---|
| R0 收口与基线 | 当前改动可提交、文档与计数一致、题库发布状态合规 | P0 | 无 | CI/ gate0 绿；工作区干净 |
| R1 多学科闭环 | 10 学科能练习 → 诊断 → 补测 → 路径 → 周报 | P0 | R0 | 至少 4 个学科完成闭环 E2E；其余学科有明确门禁 |
| R2 教材库与内容生产 | 教材可读、可检索、可生成微课草稿 | P1 | R1 | 至少 3 本教材正文入库；阅读器可用；AI 草稿只进审核 |
| R3 教师工作台 | 班级热力图、共性错题、备课建议、班级报告 | P1 | R1-6 | 教师只看到任教班级；数据来自真实 mastery/attempts |
| R4 通知、异步与可观测性 | worker、邮件/短信、周报定时、Sentry、对象存储备份 | P1 | R0 | 重启不重复生成；OTP/邀请可投递；错误可观测 |
| R5 外部服务生产化 | DeepTutor、S3、OpenMAIC、livebook 可在生产环境运行 | P1/P2 | R4 | 干净环境部署通过；安全与恢复演练通过 |
| R6 运营与机构能力 | 生命周期 UI、数据导出、班级/机构报表、支付可选 | P2 | R3、R5 | 后台可操作；导出有审计；支付默认不启用 |
| R7 不适用/暂缓 | OCR、VoiceStudio、多语言、小程序等 | N/A | 无 | 保持关闭，不进入当前版本 |

### 2.1 依赖关系

```text
R0 收口
  ↓
R1 多学科闭环 ──→ R3 教师工作台
  ↓                    ↓
R2 教材与内容        R6 运营与导出
  ↓
R4 通知/异步/监控 ──→ R5 外部服务生产化
```

关键路径：

```text
R0-1 提交 → R1-1/R1-2 先修与课标 → R1-3 去硬编码 → R1-5 题库审核 → R1-6 评测 → R1-7 学科上线
```

---

## 3. R0 收口与基线（P0）

### R0-1 提交当前题库/教材改动

**目标**：把当前工作区改动变成可回滚、可验收的一次提交，避免继续叠加。

**实现要点**：

- 检查 `git diff`，确认 `packages/db/src/schema.ts` 与 `0009/0010` 迁移一致。
- 核对新表 RLS：`textbook_editions`、`textbook_sections`、`content_chunks`、`kp_textbook_mappings` 的 SELECT 策略已写入 `infra/db/rls/gate0_rls.sql`，确认迁移后实际生效。
- 更新 `infra/scripts/gate0-assert-wsl.sh`、`gate0-smoke.ps1` 的表/策略计数。
- 把 `packages/db/data/question-bank-v1.0.xlsx` 纳入版本管理或写入 `.gitignore` 并登记来源。
- 生成 `docs/reports/r0-baseline.json`。

**验收命令**：

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm gate0:smoke
node scripts/visual-check.mjs
```

**证据**：`docs/reports/r0-baseline.json`、CI 输出、git commit。

**依赖**：无。

---

### R0-2 文档与计数同步

**目标**：消除“文档说 61 表、代码实际 65 表”的漂移。

**实现要点**：

- 更新 [WORK-PLAN.md](./WORK-PLAN.md) §2.1/§2.2 与验证记录：表数、RLS 数、题库学科数。
- 更新 [FEATURE-PLAN.md](./FEATURE-PLAN.md) §1 基线：把“M5-1 待外部资产”改为“题库已导入，先修/课标/评测待补”。
- 新建 `docs/ASSET-SOURCE-REGISTER.md`，登记 taxonomy、question-bank、textbook、livebook、OpenMAIC、DeepTutor 的来源/版本/用途（WORK-PLAN A1 仍未完成）。
- 在 [WORK-PLAN.md](./WORK-PLAN.md) 增加本计划入口。

**验收**：文档中不存在“61 表”“M5-1 完全未开始”等过期描述；`docs/ASSET-SOURCE-REGISTER.md` 存在且六项资产有来源。

**依赖**：R0-1。

---

### R0-3 题库发布状态治理

**目标**：解决“5000 题直接 `published/verified`、无逐题审核记录”的合规问题。

**现状**：

- [question-bank.ts](../packages/db/src/etl/question-bank.ts#L353-L368) 在 `--publish` 时批量置为 `published + verified`。
- [practice.ts](../apps/web/lib/practice.ts#L59-L67) 仍允许读取 `draft` 和 `published`。

**建议方案（推荐 B）**：

- **A 保留现状**：仅适用于“个人自用、题目来源可信”的临时状态；必须在报告中记录风险，不能对外宣称“已教研审核”。
- **B 回退为草稿**：把未审核学科回退为 `draft + verified=false`，先保证不变量，再按 R1-5 审核后逐科发布。
- **C 批量审核**：由教研按学科抽检并签字，写 `verified_by/verified_at` 与审计，再发布。

**执行步骤**：

1. 查询各学科 `published/verified` 数量与最近审核记录。
2. 选择 A/B/C，写入 `docs/reports/r0-question-publish-policy.json`。
3. 若选 B，新增 `--reset-publish=<subjects>` 或一次性 SQL，保留题目与映射。
4. 修正练习查询，只允许 `published + verified`（与 R1-5 合并）。

**验收**：`docs/reports/r0-question-publish-policy.json` 有决策、数量、责任人、日期；练习接口不再返回未审核题。

**依赖**：R0-1。

---

### R0-4 基线验收与冻结

**目标**：形成 R1 的稳定起点。

**验收**：

- 上述命令全部通过。
- `pnpm gate0:smoke` 表/RLS/策略数与 schema 一致。
- `docs/reports/r0-baseline.json` 记录 commit、表数、题数、学科开关状态。
- 工作区无未提交代码（数据文件按 R0-1 决策处理）。

---

## 4. R1 多学科闭环（P0/P1）

**目标**：让 10 个学科不只是“能刷题”，而是能完成“错题 → 诊断 → 补测 → 路径 → 周报”的闭环。

### R1-1 学科先修边

**目标**：为题库已导入的 9 个学科补齐 `prerequisite_edges`。

**数据契约**（CSV/XLSX）：

```text
subject_id, from_kp_id, to_kp_id, strength(hard|soft), grade_span, evidence, source_version
```

**实现要点**：

- 新建 `packages/db/src/etl/prerequisites.ts`，支持 `--dry-run`、`--subject=`、`--report=`。
- 校验：同一学科、无环、无自环、节点存在、`hard/soft` 合法；跨学科边必须显式标记。
- 确定性 UUID 或复合唯一键，重复导入幂等。
- 报告输出：各学科边数、hard/soft 比例、跨年级边数、孤立知识点数、被拒绝行。
- 页面不急着做；先出数据报告，供教研确认。

**验收命令**：

```bash
pnpm db:etl:prerequisites:dry
pnpm db:etl:prerequisites
```

**证据**：`docs/reports/r1-multi-subject-prerequisites.json`。

**提示**：2026-11-23 已补图：物理 93、化学 37 个孤立知识点按教材 TOC 锚点补 soft 边（`source=kg-fill-v1`）；语文/英语/生物/科学/历史/地理/道德与法治 47 条跨年级 soft 边提升为 hard（`source=owner-approved-rule-v1`，审核人 `lltjyc@gitee.com`）。当前 2012 条边、0 环，物理/化学孤立点均为 0；见 [r1-kg-fill-application.json](./reports/r1-kg-fill-application.json)。

**依赖**：R0、教研提供先修关系。

---

### R1-2 学科课标映射

**目标**：为题库知识点补齐 `curriculum_standards` 与 `kp_standards`。

**数据契约**：

```text
subject_id, standard_code, standard_text, stage, kp_id, confidence, source_page
```

**实现要点**：

- 新建 `packages/db/src/etl/curriculum-standards.ts`。
- 支持按学科导入；`kp_standards.confidence` 默认 1.0，规则映射低于 0.8 时标记待人工确认。
- 报告输出：课标条数、映射条数、未覆盖知识点、低置信度映射。

**验收命令**：

```bash
pnpm db:etl:standards:dry
pnpm db:etl:standards
```

**证据**：`docs/reports/r1-multi-subject-standards.json`。

**提示**：2026-11-23 已从教育部公开 PDF 抽取并导入全部 9 个非数学学科候选：生物 97 条/18 KP（36.0%）、化学 30/17（20.2%）、语文 82/10（22.7%）、英语 146/14（29.2%，含表5-表7 的 72 条主题子主题）、地理 70/7（14.9%）、历史 31/18（36.0%）、道德与法治 132/20（40.0%）、物理 56/31（20.8%）、科学 255/12（30.0%）。P0 预审已完成并落库（审核人 `lltjyc@gitee.com`）：物理 32/149 确认（21.5%）、化学 15/84 确认（17.9%），P0 候选映射已清零。剩余待办见 [STANDARDS-REVIEW-TODO.md](./STANDARDS-REVIEW-TODO.md)（210 条 P1/P2 候选映射 + 416 个未映射 KP，其中物理 117、化学 69 个未映射）；预审与落库记录见 [r1-p0-standards-prereview.md](./reports/r1-p0-standards-prereview.md)、[r1-p0-standards-application.json](./reports/r1-p0-standards-application.json)。

**依赖**：R0、外部课标数据。

---

### R1-3 去掉诊断与路径的数学硬编码

**目标**：诊断补测、学习路径按目标知识点所属学科工作。

**现状**：

- [diagnosis-service.ts](../apps/web/lib/diagnosis-service.ts#L541-L549) 固定 `subjectId="math"`、`source="taxonomy"`。
- [path-service.ts](../apps/web/lib/path-service.ts#L129-L140) 固定 `subjectId: "math"` 与 taxonomy 图谱版本。

**实现要点**：

1. 诊断补测：
   - 先读取目标 KP 的 `subjectId`。
   - `questions.subjectId = kp.subjectId`。
   - `source` 按学科取 `["taxonomy", "imported"]`；livebook 学科可加 `"livebook"`。
   - 题型与 R1-4 的统一题型清单保持一致。
2. 学习路径：
   - `subjectId` 从目标 KP 读取。
   - `graphVersion` 按学科配置，例如 `math@taxonomy@402572c`、`physics@qbank-v1.0`。
   - 无先修边时不伪造路径：返回目标节点 + 校准项，并标注“先修数据缺失”。
3. 诊断候选 BFS 增加学科过滤，避免跨学科误连。
4. 周报按学科拆分统计（至少返回 `bySubject`），不改变原有总数字段。

**验收**：

- 新增 `scripts/multi-subject-e2e.mjs`：数学、物理、语文各跑一次“答题 → 诊断 → 补测 → 路径”。
- 无先修边的学科：诊断返回 `insufficient_evidence` 或 `ready` 时有明确证据，不崩溃。
- 跨学科题目不会被召回。

**证据**：`docs/reports/r1-multi-subject-e2e.json`。

**依赖**：R1-1、R1-2、R1-4。

---

### R1-4 多选与题型统一

**目标**：让 629 道多选题可用，并统一各处的题型口径。

**现状**：

- [grading.ts](../packages/domain/src/grading.ts) 已支持 `multi_choice`。
- [practice.ts](../apps/web/lib/practice.ts#L13-L17) 的 `AUTO_GRADABLE_TYPES` 不含 `multi_choice`。
- [practice/page.tsx](../apps/web/app/practice/page.tsx#L20) 只统计 `single_choice/fill_blank`，与 `practice.ts` 不一致。

**实现要点**：

- 在 `packages/domain` 定义唯一的 `PRACTICE_TYPES` / `AUTO_GRADABLE_TYPES` 常量，web 与 ETL 共用。
- 多选评分策略 v1：全对才对，少选/多选/错选均判错；写入 `docs/DIAGNOSIS-SPEC.md` 或 `docs/GRADING-SPEC.md`。
- `question-block.tsx` 增加多选 UI：复选框、提交前校验至少选 1 项。
- 练习页与题库目录统一包含 `single_choice / multi_choice / fill_blank / calculation`；主观题仍不进入自动判分。
- 单测覆盖：全对、少选、多选、空选、乱序选项。

**验收**：`pnpm test`；`scripts/multi-subject-e2e.mjs` 包含一道多选题；题库目录数量与数据库一致。

**依赖**：R0。

---

### R1-5 题库教研审核与发布门禁

**目标**：题目发布前有审核记录；学生只能读到已审核题。

**实现要点**：

- 新建 `/internal/questions` 审核队列：按学科/年级/来源/状态筛选，展示题干、选项、答案、解析、知识点。
- API：
  - `GET /api/internal/questions?subject=&status=`
  - `POST /api/internal/questions/:id/review`（`pass` / `fix` / `reject`）
  - `POST /api/internal/questions/bulk-review`（按筛选批量，必须写审计）
- `reject` 置 `status='archived'`；`pass` 置 `verified=true + verified_by + verified_at`；`fix` 回到 `draft` 并记录原因。
- 练习查询改为 `status='published' AND verified=true`，删除 `draft` 读取。
- 题库 ETL 默认 `draft`；只有显式 `--publish=<subject>` 且该学科存在审核通过记录时才允许发布。
- 审计事件：`question.reviewed`、`question.published`、`question.archived`。

**验收**：

- `scripts/question-review-e2e.mjs`：未审核题不可练习；审核通过后可练习；reject 后不可练习；跨机构/非教研角色 403。
- 报告中记录各学科审核覆盖率（逐题/抽检/未审核）。

**证据**：`docs/reports/r1-question-review.json`。

**依赖**：R0-3、R1-4。

---

### R1-6 分学科诊断规则与评测

**目标**：每个上线学科有独立诊断评测基线，不沿用数学准确率。

**实现要点**：

- 扩展 `packages/db/src/etl/student-cases.ts`：支持 `--subject=`，数据集命名 `m1-student-cases@1.0-<subject>`。
- 每科至少 20 个案例，覆盖 `ready / insufficient_evidence / no_issue / review`，至少 5 个跨年级先修案例。
- 扩展 `packages/db/src/eval/diagnosis-eval.ts`：按学科输出 Top-1 / Top-3 / abstention / no_issue / 平均证据数。
- `docs/DIAGNOSIS-SPEC.md` 增加“分学科证据规则”章节；规则版本 `diagnosis-rules-v1-<subject>`。
- 学科优先级：
  1. 物理、化学（M5 必做）
  2. 语文、英语（题库已导入，用户量大）
  3. 生物、历史、地理、道德与法治、科学（按需）

**验收命令**：

```bash
pnpm --filter @k12/db db:eval:diagnosis -- --subject=physics
pnpm --filter @k12/db db:eval:diagnosis -- --subject=chemistry
```

**门槛**：Top-1 ≥70%、Top-3 ≥85%、abstention/no_issue 全部有明确状态；不达标必须在报告中列阻断项。

**证据**：`docs/reports/r1-subject-eval-<subject>.json`。

**提示**：2026-11-23 已应用 13 条 `textbook-order-v1` 临时 hard 边（物理 5、化学 8）。物理 20 案例含 5 ready、5 跨年级，gate 通过；化学 20 案例含 6 ready，指标 1.0，但跨年级 0、未签字。其余学科尚无 hard 边。

**依赖**：R1-1、R1-3、R1-5。

---

### R1-7 学科练习/诊断上线门禁

**目标**：把“打开 `FEATURE_SUBJECT_*`”变成有清单、有证据的动作。

**上线清单（每科）**：

- [ ] 题库导入，题目审核覆盖率达标（R1-5）
- [ ] 先修边导入且无环（R1-1）
- [ ] 课标映射覆盖率 ≥80%（R1-2）
- [ ] 20 个诊断案例与评测达标（R1-6）
- [ ] `scripts/multi-subject-e2e.mjs` 通过
- [ ] 学科开关默认关闭，验收后逐科打开

**实现要点**：

- 新建 `docs/SUBJECT-ONBOARDING.md`，每科一张表记录上述证据。
- `apps/web/lib/features.ts` 保持环境变量开关；后台可增加只读展示（不引入数据库开关，避免和 env 双源）。
- 未开放学科统一返回 403，错误码 `SUBJECT_DISABLED`。
- 内容/微课上线门禁与 M5-3 教研签字在 R2-6 完成后追加到同一清单。

**验收**：每科有签字与证据；关闭时练习/诊断/路径均 403；打开后 E2E 通过。

**证据**：`docs/reports/r1-subject-onboarding-<subject>.json`。

**依赖**：R1-1 ~ R1-6。

---

### R1-8 错因库接入（P2）

**目标**：让 `misconceptions` 表从“空置”变成诊断证据的一部分。

**实现要点**：

- 新建 `packages/db/src/etl/misconceptions.ts`：导入知识点错因标签、描述、证据规则、补救建议。
- 审核：`verified` + `verified_by/at`；平台错因需审核后对学生可见。
- 诊断证据规则新增“错因匹配”：
  - 只在有已验证错因时参与；
  - 错因不替代先修链根因，只作为解释与补救建议；
  - 无证据时仍返回 `insufficient_evidence`。
- 前端诊断页展示“可能错因”与“补救建议”，标注来源。

**验收**：单测覆盖错因证据规则；诊断解释不改变根因排序；`pnpm --filter @k12/db db:eval:diagnosis` 回归不下降。

**证据**：`docs/reports/r1-misconceptions.json`。

**依赖**：R1-6。

---

## 5. R2 教材库与内容生产（P1）

**目标**：教材从“PDF 目录”变成“可读、可查、可生成微课”的内容资产。

### R2-1 教材正文全量解析

**现状**：只有 1 本数学七上 dry-run，206 个切片；`textbook_editions` 已有 2,011 条目录。

**实现要点**：

- 完善 `packages/db/src/etl/textbook-content.ts`：
  - 支持 `--stage`、`--subject`、`--edition`、`--grade`、`--semester`、`--apply`。
  - 批量模式：按学科/年级分批，失败不阻塞其他书；输出每本报告。
  - 幂等：`content_hash` 不变时跳过；章节/切片使用确定性键。
  - 解析质量：低文本页、扫描页、乱码页写入 `metadata` 并报告。
- Python 提取器 `packages/db/scripts/pdf_extract.py` 增加页范围、目录识别、文本清洗。
- 先做 3 本：数学七上、物理八上、化学九上；再按学期扩展。

**验收命令**：

```bash
pnpm db:etl:textbook-content:dry -- --stage=初中 --subject=数学 --grade=七年级 --semester=上
pnpm db:etl:textbook-content -- --stage=初中 --subject=数学 --grade=七年级 --semester=上 --apply
```

**证据**：`docs/reports/r2-textbook-content-<subject>.json`。

**依赖**：R0、教材 PDF 根目录可访问。

---

### R2-2 教材阅读器

**目标**：学生/教师可以按“教材 → 章 → 节 → 切片”阅读，支持公式与图片占位。

**实现要点**：

- 新路由：
  - `/textbook`：教材目录（学段/学科/版本/年级/学期筛选）
  - `/textbook/[editionId]`：章节树 + 正文切片 + 上一节/下一节
- API：
  - `GET /api/textbook/editions`
  - `GET /api/textbook/editions/:id/sections`
  - `GET /api/textbook/sections/:id/chunks`
- 访问控制：`visibility=platform` 的教材对登录用户可见；`org/private` 只对本机构可见；正文切片仅通过内容服务读取。
- 渲染：文本 + KaTeX；图片先用占位与页码跳转，不做 PDF 直链。
- 响应式：390/768/1440；键盘可导航；空态与解析失败提示。

**验收**：`node scripts/visual-check.mjs`；`node scripts/a11y-check.mjs`；跨机构教材不可见。

**证据**：`docs/reports/r2-textbook-reader.json`。

**依赖**：R2-1。

---

### R2-3 教材检索/RAG（P2）

**目标**：按问题检索教材片段，为微课生成和 AI 解释提供引用。

**实现要点**：

- 新迁移 `0011_content_chunk_embeddings.sql`：`content_chunk_embeddings(chunk_id, embedding vector, model, dim, created_at)`，带 RLS。
- 新增 embedding 任务：复用 AI 网关，批量写入；失败重试；成本写 `usage_ledger`。
- API：`GET /api/textbook/search?q=&subject=&limit=`，返回 chunk、章节、页码、相似度。
- 评测：准备 30 条“问题 → 正确章节”标注，计算 Recall@5；目标 ≥80%。
- 未配置 AI 时返回 503 或降级为关键词检索（Postgres full-text）。

**验收**：`docs/reports/r2-textbook-rag.json`；检索结果不跨机构；成本可追溯。

**依赖**：R2-1、AI 网关可用。

---

### R2-4 AI 微课草稿（F1-5）

**目标**：从知识点/教材片段生成微课草稿，人工审核后才能发布。

**实现要点**：

- 新 Prompt：`micro_lesson@v1`，输入知识点、课标、教材片段、常见错因；输出标题、目标、分块内容、例题、小结。
- 新 API：`POST /api/internal/content/generate`：
  - 仅 owner/admin/teacher/content_editor 可用；
  - 写入 `content_items(source=ai)` + `content_versions(draft)`；
  - 记录 `ai_runs`、`usage_ledger`、审计；
  - 失败返回模板草稿，不阻塞。
- `/internal/content` 增加“AI 生成草稿”入口，展示引用来源（section/chunk ID）。
- 生成内容固定 `draft`，必须走现有审核 → 发布链路；禁止自动发布。

**验收**：`scripts/ai-micro-lesson-e2e.mjs`：生成 → 审核 → 发布 → 学生可见；AI 失败 → 模板草稿；跨角色 403；引用可追溯。

**证据**：`docs/reports/r2-ai-micro-lesson.json`。

**依赖**：R1-5、R2-2、R2-3（可选）。

---

### R2-5 教材-知识点映射人工确认

**目标**：只有 `verified=true` 的教材映射参与阅读推荐、检索与微课生成。

**实现要点**：

- 新页面 `/internal/textbook-mappings`：按学科/教材/章节筛选，展示 KP、章节、置信度、方法，支持通过/驳回。
- API：`GET /api/internal/textbook-mappings`、`POST /api/internal/textbook-mappings/:id/verify`。
- 审计：`textbook_mapping.verified`。
- 未确认映射在阅读器与生成链路中排除。

**验收**：未确认映射不出现在推荐/生成引用；确认后出现；跨角色 403。

**证据**：`docs/reports/r2-textbook-mappings.json`。

**依赖**：R2-1。

---

### R2-6 科学内容教研审核（M5-3）

**目标**：物理/化学教材内容与微课在发布前有教研审核记录与签字。

**实现要点**：

- 复用 `content_items/content_reviews/content_versions`，不新建审核体系。
- 每个科学学科至少完成：
  - 1 本教材正文解析并人工抽检（R2-1）；
  - 1 个微课草稿生成 → 人工修订 → 审核通过 → 发布（R2-4）；
  - 知识点-教材映射抽检通过（R2-5）。
- 审核记录写 `source`、`license`、审核人、日期、意见；发布前必须有当前版本审核通过记录。
- `docs/SUBJECT-ONBOARDING.md` 增加“科学内容审核”栏位。

**验收**：`docs/reports/r2-science-content-review.json` 记录审核人/日期/结论；未审核内容不可发布；下架保留历史版本。

**依赖**：R2-1、R2-4、R2-5。

---

## 6. R3 教师工作台（P1）

**目标**：教师能看到班级共性薄弱点并快速备课；数据只来自任教班级。

### R3-1 班级学情聚合 API

**实现要点**：

- 新建 `apps/web/lib/teacher-analytics.ts`。
- API：
  - `GET /api/teacher/classes/:id/mastery`：按知识点聚合平均掌握度、证据数、学生数、分布。
  - `GET /api/teacher/classes/:id/mistakes`：按题目聚合错误率、错误人数、关联知识点。
  - `GET /api/teacher/classes/:id/overview`：班级概览（学生数、作业数、最近活跃）。
- 权限：仅该班级任教教师、机构 admin；学生只能看本人。
- 性能：为 `attempts(class_id, question_id)`、`mastery(knowledge_point_id)` 增加必要索引；p95 < 500ms。

**验收**：A/B 校隔离；数值与原始 attempts/mastery 对账一致；学生不能看班级聚合。

**证据**：`docs/reports/r3-teacher-analytics.json`。

**依赖**：R1-6。

---

### R3-2 班级知识点热力图

**实现要点**：

- `/teacher/classes/[id]` 增加“学情”页签，或在 `/teacher` 内展开。
- 热力图：行=学生，列=知识点（按章节分组），颜色=掌握度/证据状态；支持只看薄弱、按章节筛选。
- 空态：无考试/无掌握度时提示“先布置作业或练习”。
- 响应式：390px 横向滚动；提供表格视图作为无障碍替代。

**验收**：`node scripts/visual-check.mjs`；`node scripts/a11y-check.mjs`；数据与 R3-1 API 一致。

**证据**：`docs/reports/r3-teacher-heatmap.json`。

**依赖**：R3-1。

---

### R3-3 共性错题

**实现要点**：

- 班级页“共性错题”列表：题干摘要、错误率、错误人数、知识点、最近出现时间。
- 点击进入题目详情：选项分布、典型错误答案、关联掌握度。
- 支持按章节/知识点/错误率排序；支持一键加入作业草稿（复用现有作业创建）。

**验收**：错误率与 attempts 对账；不泄露其他班级；加入作业后题目快照正确。

**证据**：`docs/reports/r3-common-mistakes.json`。

**依赖**：R3-1。

---

### R3-4 备课建议

**实现要点**：

- 规则优先：薄弱 Top5 知识点 → 推荐已发布微课/教材章节/题目组。
- AI 仅解释“为什么推荐”，失败返回模板；不改变推荐排序。
- 推荐结果必须引用真实 `content_items` / `textbook_sections` / `questions` ID。
- 教师可一键创建作业草稿或打开微课。

**验收**：推荐项均可在库中查到；AI 失败不影响推荐；无内容时给明确空态。

**证据**：`docs/reports/r3-teaching-suggestions.json`。

**依赖**：R2-2、R3-1、R3-3。

---

### R3-5 班级报告导出

**实现要点**：

- `GET /api/teacher/classes/:id/report?format=pdf|csv`：
  - 班级概览、薄弱知识点、共性错题、作业完成率；
  - PDF 复用打印样式；CSV 不含学生答案全文与手机号/邮箱。
- 审计：`class.report.exported`；记录导出人、范围、时间。
- 权限：任教教师/机构 admin。

**验收**：导出内容与页面一致；审计可查；学生 403。

**证据**：`docs/reports/r3-class-report-export.json`。

**依赖**：R3-1 ~ R3-4。

---

## 7. R4 通知、异步与可观测性（P1/P2）

### R4-1 后台 Worker 与任务队列

**目标**：把轮询、周报、通知从“请求触发”改为“常驻任务”，支持重启恢复与幂等。

**技术决策（建议）**：

- 阶段一：使用现有 `jobs` 表 + 独立 worker 进程（Postgres 队列），不引入 Redis。
- 阶段二：多实例/高并发时再引入 Redis + BullMQ；接口保持不变。

**实现要点**：

- 新建 `apps/worker`（或 `apps/web/worker`）：
  - 轮询 `jobs`，按 `type` 分发；
  - `FOR UPDATE SKIP LOCKED` 领取任务；
  - 失败重试与退避；最大次数可配置；
  - 优雅退出；重启后从 `runId/pollUrl` 恢复。
- 迁移 OpenMAIC 轮询：`getGeneration` 只读状态，worker 负责推进；避免双写冲突。
- 周报、通知、教材 embedding 也走 worker。
- 新增 `pnpm worker:dev`、`pnpm worker:start`。

**验收**：`scripts/worker-e2e.mjs`：生成中杀 worker → 重启 → 继续轮询；不重复生成；周报只生成一份；任务积压可观测。

**证据**：`docs/reports/r4-worker-queue.json`。

**依赖**：R0。

---

### R4-2 邮件/短信通道

**目标**：OTP、家长邀请、周报通知可真实投递。

**实现要点**：

- 新建 `apps/web/lib/mailer.ts`：SMTP 配置（`SMTP_*`），模板化邮件；开发环境用 MailHog。
- OTP：
  - 生产环境 `AUTH_OTP_DEV_CODE=false`；
  - 发送失败返回 502，不泄露验证码；
  - 增加发送审计与限流。
- 家长邀请：发送邀请链接邮件；页面保留“复制链接”兜底。
- 短信作为可选适配器；未配置时只走邮件。
- 所有邮件不含答案、手机号、姓名等敏感信息（按现有日志规范）。

**验收**：`scripts/mail-e2e.mjs`：MailHog 收到 OTP 与邀请邮件；生产模式不返回 devCode；无效邮箱不泄露账号是否存在。

**证据**：`docs/reports/r4-mail-otp.json`。

**依赖**：R0。

---

### R4-3 周报定时生成与推送

**实现要点**：

- Worker 每周固定时间生成上周周报；按 `(org, user, type, period)` upsert，保持幂等。
- 只对上周有 attempts 的学生生成；无数据跳过。
- 生成后写站内通知（R4-4）或邮件（R4-2）。
- 失败重试；连续失败告警到日志/审计。

**验收**：`scripts/weekly-scheduler-e2e.mjs`：同一周只生成 1 条；重复执行不重复推送；失败可重试。

**证据**：`docs/reports/r4-weekly-scheduler.json`。

**依赖**：R4-1、R4-2。

---

### R4-4 站内通知中心（P2）

**实现要点**：

- 新迁移 `0012_notifications.sql`：`notifications(id, org_id, user_id, type, title, body, link, read_at, created_at)` + RLS。
- 事件：作业发布、周报就绪、内容审核结果、权益不足、教师交接。
- `/notifications` 页面与顶部未读数。
- 通知不包含答案与敏感字段。

**验收**：通知只对本人可见；已读/未读正确；跨租户 0 行。

**证据**：`docs/reports/r4-notifications.json`。

**依赖**：R4-1。

---

### R4-5 Sentry 与可观测性

**实现要点**：

- 接入 `@sentry/nextjs`：客户端/服务端/edge 初始化；`SENTRY_DSN` 为空时禁用。
- 全局错误边界；API 错误附带 `requestId`；PII 脱敏（邮箱、手机号、姓名、答案）。
- 关键指标：诊断 p95、AI 失败率、判分错误率、跨租户拒绝数、任务积压。
- 保留现有 pino 结构化日志。

**验收**：`scripts/sentry-smoke.mjs`（或测试错误）能被捕获；事件中无 PII；未配置 DSN 时应用正常运行。

**证据**：`docs/reports/r4-observability.json`。

**依赖**：R0。

---

### R4-6 对象存储备份与恢复

**实现要点**：

- 新建 `infra/scripts/s3-backup.sh`：导出 bucket 清单与对象到备份目录/另一 bucket；生成 manifest 与 sha256。
- 恢复脚本 `s3-restore.sh`；`s3-roundtrip-check.sh` 做备份→删除→恢复→校验。
- 保留策略与 `s3:cleanup` 一致；默认 90 天，可 dry-run。
- 演练记录写入 `docs/reports/r4-object-backup.json`。

**验收**：`pnpm s3:backup`、`pnpm s3:roundtrip` 通过；对象数与校验和一致；失败可重试。

**依赖**：R5-2（正式 S3）或本机 s3rver 先行验证。

---

## 8. R5 外部服务生产化（P1/P2）

### R5-1 DeepTutor 生产化

**现状**：`integrations/deeptutor/` 是补丁包，需手工复制到外部仓库；生产 HTTPS/CORS/完整模块未完成；无 outbox 与 JWT 失效。

**实现要点**：

- 补丁版本化：
  - 记录上游 commit/版本；
  - `integrations/deeptutor/apply.sh` 校验版本后复制文件与注册路由；
  - CI 对补丁做语法/导入检查。
- 部署：
  - HTTPS、Cookie `Secure`、`SameSite=Lax`；
  - `CORS_ORIGINS` 只允许 `ai.<domain>`；
  - 启用鉴权；完整模块按需安装；
  - DeepTutor 备份加密。
- 同步可靠性：
  - 主应用新增 `outbox_events` 表 + worker 重试；
  - 失败告警；幂等键沿用 `eventId`。
- 安全：
  - JWT 增加 `token_version` 或 `jti` 黑名单，删除账号后旧令牌失效；
  - SSO 票据单次使用（`jti` 重放表）。

**验收**：`scripts/deeptutor-production-e2e.mjs`：干净环境部署 → SSO → 同步 → 事件 → 内容回传 → 删除 → 旧令牌 401；CORS/HTTPS 检查通过。

**证据**：`docs/reports/r5-deeptutor-production.json`。

**依赖**：R4-1。

---

### R5-2 S3/MinIO 正式环境

**实现要点**：

- 创建 bucket、IAM 最小权限、生命周期规则、CORS。
- 校验 `getSignedObjectUrl` 在生产域名可用；有效期 60–3600 秒。
- 对象路径按 `org_id` 隔离；公开内容与私有内容分桶或分前缀。
- 接入 R4-6 备份。
- `s3:cleanup` 在正式环境 dry-run 后启用。

**验收**：上传/下载/签名 URL/过期/清理/备份恢复全部通过；无跨租户对象访问。

**证据**：`docs/reports/r5-s3-production.json`。

**依赖**：正式 S3/MinIO 凭据。

---

### R5-3 OpenMAIC 生产接入与生成 UI

**实现要点**：

- 生产配置：`OPENMAIC_BASE_URL`、契约版本、超时、轮询间隔、最大重试、`OPENMAIC_SECRET_REF`；上游凭据不落库。
- 每机构独立 owner 绑定；并发限制与配额；失败不影响诊断/作业。
- `/internal/openmaic` 增加生成页：
  - 选择素材、填写需求、创建生成；
  - 列表展示状态、warning、retry；
  - 结果进入 `review`，跳转内容审核。
- 轮询交给 R4-1 worker；页面只读状态。
- 网络与安全：出网策略、TLS、代理、请求超时与退避。

**验收**：UI 创建真实生成 → worker 轮询 → 成功/警告 → 内容 `review`；失败注入与重启恢复通过；A/B owner 隔离。

**证据**：`docs/reports/r5-openmaic-production.json`。

**依赖**：R4-1、R5-2（转存）。

---

### R5-4 livebook 正式内容包

**实现要点**：

- 独立 origin 与 TLS；主站 Cookie 不发送到该域。
- 内容包 manifest：版本、文件、必要交互 ID、媒体资源；短期签名 URL。
- 校验：`origin/source/session/lesson/version/递增 seq`；不支持的旧内容只显示“已打开”。
- CSP：`frame-src` 白名单、`object-src 'none'`、`frame-ancestors 'none'`。
- 浏览器矩阵：Chrome/Edge/Safari；弱网/离线。

**验收**：正式内容包 E2E；伪造事件/重放/跨用户 session 全部拒绝；离线降级与恢复通过。

**证据**：`docs/reports/r5-livebook-content.json`。

**依赖**：正式 livebook 内容包与授权。

---

## 9. R6 运营与机构能力（P2）

### R6-1 学校生命周期后台页面

**实现要点**：

- `/admin/lifecycle`：升班、转班、教师离职交接。
- 每个操作先 dry-run，展示差异（学生数、班级、教师、影响范围），确认后 apply。
- 结果与审计展示；失败可回滚（按现有 service 能力）。
- 权限：机构 owner/admin。

**验收**：`scripts/lifecycle-ui-e2e.mjs`；dry-run 不写库；apply 后原班级归档；审计可查。

**证据**：`docs/reports/r6-lifecycle-ui.json`。

**依赖**：R0（现有 API）。

---

### R6-2 机构数据导出

**实现要点**：

- `GET /api/admin/export?type=classes|assignments|attempts|mastery`：
  - CSV/ZIP；按 org 隔离；
  - 去除答案全文、手机号、邮箱等敏感字段；
  - 写审计 `org.data.exported`。
- 大批量走 worker，生成下载链接（短期签名）。
- 导出范围与权限在页面明确展示。

**验收**：导出内容与库一致；跨机构 0 行；审计可查；大文件不阻塞请求。

**证据**：`docs/reports/r6-data-export.json`。

**依赖**：R4-1。

---

### R6-3 班级/机构报表

**实现要点**：

- 在个人周报之外增加：
  - 班级周报/月报：活跃度、作业完成率、薄弱知识点、共性错题；
  - 机构月报：班级对比、教师活跃、内容使用、AI 成本。
- 复用 R3-1 聚合与 R3-5 导出。
- 报告只读快照，不随内容更新漂移。

**验收**：报表数字与聚合 API 一致；权限隔离；导出审计。

**证据**：`docs/reports/r6-org-reports.json`。

**依赖**：R3、R4。

---

### R6-4 支付/订单/退款/对账（默认 N/A）

**现状**：`plans/orders/subscriptions/payment_events` 表存在，无代码；个人自用模式跳过。

**若启用**：

- 支付适配器（微信/支付宝/Stripe 任一）；
- 回调幂等、乱序处理、退款、每日对账；
- 权益发放与回收；
- 支付事件写 `event_log` 与审计。

**验收**：重复/乱序回调不重复发权益；退款可追溯；对账差异为 0。

**默认决策**：`不适用`，保留 `entitlements` 作为功能开关。

---

### R6-5 套餐/订阅 UI（默认 N/A）

随 R6-4 启用；当前不开发。

---

## 10. 不适用/暂缓

| 项 | 原因 | 状态 |
|---|---|---|
| 拍照 OCR 录题 | 第一版明确不做；题库已导入 | 不适用 |
| VoiceStudio 音频生产 | 离线工具，非运行时依赖 | 暂缓 |
| 多语言 | 首发单语言 | 不适用 |
| 小程序原生 | 第一版 Web 优先 | 不适用 |
| 自研大模型训练 | 使用外部模型/网关 | 不适用 |
| 通用 AI 聊天产品 | 产品边界外；DeepTutor 承担 AI 学习空间 | 不适用 |
| 学校教务系统（排课/考勤/审批） | 产品边界外 | 不适用 |
| 支付/催缴 | 个人自用默认跳过 | 不适用 |

---

## 11. 数据与迁移清单

| 迁移 | 表 | 用途 | 状态 |
|---|---|---|---|
| `0009_textbook_catalog.sql` | `textbook_editions` | 教材目录 | 已写，未提交 |
| `0010_textbook_content.sql` | `textbook_sections`、`content_chunks`、`kp_textbook_mappings` | 教材正文与映射 | 已写，未提交 |
| `0011_content_chunk_embeddings.sql` | `content_chunk_embeddings` | RAG 向量 | 待开始（R2-3） |
| `0012_notifications.sql` | `notifications` | 站内通知 | 待开始（R4-4） |
| `0013_outbox_events.sql` | `outbox_events` | DeepTutor/同步重试 | 待开始（R5-1） |
| 暂无新表 | `questions` 现有 `verified/status` | 题库审核 | 复用现有字段（R1-5） |
| 暂无新表 | `misconceptions` 现有字段 | 错因库 | 复用现有表（R1-8） |

**新增表必须同时提交**：

- `org_id`（如适用）与索引；
- RLS SELECT/INSERT/UPDATE/DELETE 策略；
- 跨租户拒绝测试；
- Gate 0 计数更新。

---

## 12. 环境变量与外部资产

### 12.1 环境变量

| 变量 | 任务 | 必填 |
|---|---|---|
| `FEATURE_SUBJECT_*` | R1-7 | 是（逐科） |
| `SMTP_HOST/PORT/USER/PASSWORD/FROM` | R4-2 | 生产必填 |
| `AUTH_OTP_DEV_CODE=false` | R4-2 | 生产必填 |
| `SENTRY_DSN` | R4-5 | 建议 |
| `REDIS_URL` | R4-1 阶段二 | 可选 |
| `S3_*` | R5-2 | 生产必填 |
| `OPENMAIC_*` | R5-3 | 生产必填 |
| `DEEPTUTOR_*` | R5-1 | 生产必填 |
| `AI_BASE_URL/AI_API_KEY/AI_MODEL_*` | R2-3/R2-4 | 是 |
| `LIVEBOOK_*` | R5-4 | 生产必填 |
| `GRAPH_VERSION` | R1-3 | 按学科配置 |

### 12.2 外部资产

| 资产 | 用于 | 状态 |
|---|---|---|
| 各学科先修关系 CSV/XLSX | R1-1 | 待提供 |
| 各学科课标条目 | R1-2 | 9 个非数学学科已从教育部公开 PDF 生成待审候选；数学已确认 |
| 各学科 20 个诊断案例 | R1-6 | 物理/化学已有合成基线；真实案例待教研 |
| 题目审核人/签字 | R1-5 | 待安排 |
| 教材 PDF 根目录 | R2-1 | 已有 `G:\K12电子教材\教材` |
| livebook 正式内容包与授权 | R5-4 | 待提供 |
| OpenMAIC 生产实例与 Key | R5-3 | 本机已有联调实例 |
| DeepTutor 部署环境 | R5-1 | 本机已有联调环境 |
| 正式 S3/MinIO | R5-2 | 待提供 |

---

## 13. 验收与发布门禁

### 13.1 每个任务的通用门禁

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm gate0:smoke
```

涉及 UI：

```bash
node scripts/visual-check.mjs
node scripts/a11y-check.mjs
```

涉及多租户：

```bash
pnpm m3:isolation
```

### 13.2 阶段门禁

| 阶段 | 必须通过 |
|---|---|
| R0 | typecheck/lint/test/build/gate0/visual |
| R1 | 通用门禁 + `scripts/multi-subject-e2e.mjs` + 分学科评测 + 题库审核 E2E |
| R2 | 通用门禁 + 教材 ETL 报告 + 阅读器 visual/a11y + AI 草稿 E2E |
| R3 | 通用门禁 + 教师聚合对账 + 热力图 visual/a11y + 导出审计 |
| R4 | 通用门禁 + worker 重启恢复 + MailHog + 周报幂等 + 备份往返 |
| R5 | 通用门禁 + 干净环境部署 + SSO/同步/生成/livebook 安全 E2E |
| R6 | 通用门禁 + 生命周期 UI + 导出隔离 + 报表对账 |

### 13.3 安全不变量（不可降级）

- 学生只读 `published + verified` 题目与已发布内容。
- 所有租户查询走 RLS；新增表必须有策略与跨租户测试。
- 答案、手机号、邮箱、姓名不得进入日志、URL、错误信息。
- AI 生成内容一律 `draft`，人工审核后才能发布。
- AI 只解释规则结果，不改变根因排序。
- 家长访问必须同时满足 `guardian_links` 与 `consents`。
- 教师只能访问任教班级。

---

## 14. 风险与应对

| 风险 | 概率 | 影响 | 应对 |
|---|---|---|---|
| 先修边/课标数据质量不足 | 高 | 高 | 先小范围（物理/化学）验证；报告列出拒绝行与孤点；不凑数 |
| 5000 题审核成为瓶颈 | 高 | 中 | 分层审核：首发学科逐题，其他学科抽检 + 规则校验；未审核不发布 |
| 多学科评测不达标 | 中 | 高 | 不沿用数学指标；每科独立基线；不达标不打开开关 |
| 教材解析质量差（扫描页/公式） | 中 | 中 | 解析报告标注低文本页；先覆盖 3 本；公式用占位/人工校对 |
| AI 生成内容误导 | 中 | 高 | 强制 draft + 引用来源 + 人工审核；AI 失败降级模板 |
| Worker 重复执行 | 中 | 高 | `FOR UPDATE SKIP LOCKED` + 幂等键 + 唯一索引；重启恢复测试 |
| DeepTutor 上游漂移 | 中 | 中 | 补丁版本化 + 上游版本校验 + CI 检查 |
| livebook 正式内容安全 | 中 | 高 | 独立 origin + CSP + sandbox + 事件校验 + 安全回归 |
| 对象存储/备份不完整 | 中 | 高 | S3 备份往返演练；备份清单与校验和；定期恢复演练 |
| 范围再次膨胀 | 高 | 高 | 按 R0→R6 顺序；支付/OCR/VoiceStudio 保持不适用；每阶段可独立停止 |

---

## 15. 执行顺序与演示标准

### 15.1 1 人执行

```text
R0 → R1-1 → R1-2 → R1-3 → R1-4 → R1-5 → R1-6 → R1-7
   → R2-1 → R2-2 → R2-4 → R2-5 → R2-6
   → R3-1 → R3-2 → R3-3 → R3-4 → R3-5
   → R4-1 → R4-2 → R4-3 → R4-5 → R4-6
   → R5-1 → R5-2 → R5-3 → R5-4
   → R6-1 → R6-2 → R6-3
```

可选后置：R1-8、R2-3、R4-4、R6-4/R6-5。

### 15.2 2–3 人并行

| 角色 | 负责 |
|---|---|
| 全栈 A | R0、R1-1 ~ R1-5、R2-1 ~ R2-4、R4-1 |
| 全栈/AI B | R1-6 ~ R1-8、R2-5/R2-6、R4-2/R4-3、R5-1 |
| 前端/数据 C | R3、R4-4/R4-5、R5-3/R5-4、R6 |

共同：教研审核、评测复核、跨租户验收。

### 15.3 里程碑演示

| 阶段 | 演示内容 |
|---|---|
| R0 | 干净工作区；CI/gate0 绿；题库发布策略有记录 |
| R1 | 物理：答题 → 诊断 → 补测 → 路径；语文：答题 → 诊断 → 路径；题库审核通过/驳回 |
| R2 | 打开教材章节 → 检索片段 → 生成微课草稿 → 审核 → 发布 |
| R3 | 教师打开班级热力图 → 共性错题 → 备课建议 → 导出报告 |
| R4 | 关闭 worker 再启动，OpenMAIC 继续轮询不重复；OTP/邀请邮件到达；周报只发一次 |
| R5 | 干净环境部署 DeepTutor/S3/OpenMAIC/livebook，安全与恢复通过 |
| R6 | 后台升班 dry-run → apply；导出 CSV 有审计 |

---

## 16. 进度追踪

| 阶段 | 任务 | 优先级 | 状态 | 证据 |
|---|---|---|---|---|
| R0 | R0-1 提交当前改动 | P0 | 完成 | `docs/reports/r0-baseline.json` |
| R0 | R0-2 文档与计数同步 | P0 | 完成 | `docs/ASSET-SOURCE-REGISTER.md`、WORK-PLAN/FEATURE-PLAN diff |
| R0 | R0-3 题库发布状态治理 | P0 | 完成 | `docs/reports/r0-question-publish-policy.json` |
| R0 | R0-4 基线验收与冻结 | P0 | 完成 | `docs/reports/r0-baseline.json` |
| R1 | R1-1 学科先修边 | P0 | 完成（规则边 + 跨年级 hard 提升） | `docs/reports/r1-multi-subject-prerequisites.json`、`r1-kg-fill-application.json` |
| R1 | R1-2 学科课标映射 | P0 | 进行中（9 个非数学学科候选课标已导入，待教研确认） | `docs/reports/r1-public-standards-extraction-*.json`、`r1-multi-subject-standards.json` |
| R1 | R1-3 去数学硬编码 | P0 | 完成 | `docs/reports/r1-multi-subject-e2e.json`（21/21） |
| R1 | R1-4 多选与题型统一 | P0 | 完成 | 106 个单测通过 |
| R1 | R1-5 题库审核与发布门禁 | P0 | 完成 | `docs/reports/r1-question-review.json`（6/6） |
| R1 | R1-6 分学科诊断评测 | P0 | 进行中（13 条临时 hard 边；物理达标；化学跨年级/签字未过） | `r1-hard-edge-application.json`、`r1-subject-eval-{physics,chemistry}.json` |
| R1 | R1-7 学科练习/诊断上线门禁 | P0 | 完成 | `docs/SUBJECT-ONBOARDING.md`、`r1-subject-readiness.json` |
| R1 | R1-8 错因库接入 | P2 | 完成 | `docs/reports/r1-misconceptions.json`（6/6）、`r1-misconceptions-etl.json` |
| R2 | R2-1 教材正文全量解析 | P1 | 完成（数学/物理/化学 3 本） | `docs/reports/r2-textbook-content-*.json` |
| R2 | R2-2 教材阅读器 | P1 | 完成 | `docs/reports/r2-textbook-reader.json`（7/7） |
| R2 | R2-3 教材检索/RAG | P2 | 待开始（待嵌入与标注集） | `r2-textbook-rag.json` |
| R2 | R2-4 AI 微课草稿 | P1 | 完成（模板降级） | `docs/reports/r2-ai-micro-lesson.json`（3/3） |
| R2 | R2-5 教材映射人工确认 | P1 | 完成 | `docs/reports/r2-textbook-mappings.json`（5/5） |
| R2 | R2-6 科学内容教研审核 | P1 | 待开始（待内容与签字） | `r2-science-content-review.json` |
| R3 | R3-1 班级学情聚合 API | P1 | 完成 | `docs/reports/r3-teacher-analytics.json` |
| R3 | R3-2 热力图 | P1 | 完成 | 同上 |
| R3 | R3-3 共性错题 | P1 | 完成 | 同上 |
| R3 | R3-4 备课建议 | P1 | 完成（规则推荐） | 同上 |
| R3 | R3-5 班级报告导出 | P2 | 完成（CSV） | 同上 |
| R4 | R4-1 Worker/队列 | P1 | 完成 | `packages/db/src/worker.ts` |
| R4 | R4-2 邮件/短信 | P1 | 进行中（代码完成，SMTP 未联调） | `apps/web/lib/mailer.ts` |
| R4 | R4-3 周报定时 | P1 | 完成 | `docs/reports/r4-weekly-scheduler.json`（72/72，重复执行不重复推送） |
| R4 | R4-4 站内通知 | P2 | 完成 | `docs/reports/r4-notifications.json`（9/9） |
| R4 | R4-5 Sentry | P1 | 完成（轻量 Envelope，无 DSN 自动禁用） | `docs/reports/r4-observability.json`（13/13） |
| R4 | R4-6 对象存储备份 | P1 | 进行中（代码完成，S3 未联调） | `apps/web/scripts/s3-backup.mjs` |
| R5 | R5-1 DeepTutor 生产化 | P1 | 待开始（外部部署） | `r5-deeptutor-production.json` |
| R5 | R5-2 S3 正式环境 | P1 | 待开始（外部环境） | `r5-s3-production.json` |
| R5 | R5-3 OpenMAIC 生产接入 | P2 | 进行中（生成 UI 完成，真实实例未跑） | `apps/web/app/internal/openmaic/page.tsx` |
| R5 | R5-4 livebook 正式内容包 | P2 | 待开始（外部内容） | `r5-livebook-content.json` |
| R6 | R6-1 生命周期 UI | P2 | 完成 | `docs/reports/m3-5-lifecycle-drill.json`（19/19） |
| R6 | R6-2 机构数据导出 | P2 | 完成（班级 CSV + 机构 CSV） | `docs/reports/r6-org-reports.json` |
| R6 | R6-3 班级/机构报表 | P2 | 完成 | `docs/reports/r6-org-reports.json`（2/2） |
| R6 | R6-4 支付/订单 | N/A | 不适用 | 保留 entitlements |
| R6 | R6-5 套餐/订阅 UI | N/A | 不适用 | 随 R6-4 |

> 2026-11-23 执行快照：R0、R1-1/R1-3/R1-4/R1-5/R1-7/R1-8、R2-1/R2-2/R2-4/R2-5、R3、R4-1/R4-3/R4-4/R4-5、R6-1/R6-2/R6-3 已完成；部分完成 R1-2（9 个非数学学科候选课标已导入，待教研确认）、R1-6（13 条临时 hard 边已导入）、R4-2、R4-6、R5-3；R2-3、R2-6、R5-1/R5-2/R5-4 因外部数据/环境阻塞，见 [execution-status-2026-11-22.json](./reports/execution-status-2026-11-22.json) 与 [r1-external-data-intake-2026-11-23.json](./reports/r1-external-data-intake-2026-11-23.json)。

---

## 17. 缺口到任务映射

| 原始缺口 | 任务 | 完成标志 |
|---|---|---|
| 当前改动未提交 | R0-1 | git 工作区干净，CI 绿 |
| 文档计数过期 | R0-2 | WORK-PLAN/FEATURE-PLAN 与实际一致 |
| 5000 题无审核发布 | R0-3、R1-5 | 发布策略有记录；练习只读已审核题 |
| 10 学科缺先修边 | R1-1 | 各学科边数、无环、孤点报告 |
| 10 学科缺课标 | R1-2 | 覆盖率 ≥80% |
| 诊断补测硬编码数学 | R1-3 | 非数学学科可补测 |
| 路径硬编码数学 | R1-3 | 非数学学科可生成路径 |
| 多选题不可用 | R1-4 | 多选 UI/判分/E2E |
| 分学科评测缺失 | R1-6 | 每科 Top-1/Top-3 报告 |
| 科学教研审核缺失 | R2-6 | 教研签字 + 内容审核记录 |
| 错因库空置 | R1-8 | 错因参与解释，不改变根因 |
| 教材正文只有 1 本 dry-run | R2-1 | 至少 3 本正文入库 |
| 无教材阅读器 | R2-2 | `/textbook` 可用 |
| 无教材检索/RAG | R2-3 | Recall@5 ≥80% |
| 无 AI 微课生成 | R2-4 | 草稿 → 审核 → 发布闭环 |
| 教材映射未确认 | R2-5 | 仅 verified 映射参与 |
| 教师热力图/共性错题/备课缺失 | R3-1 ~ R3-4 | 班级页可用，数据对账 |
| 无班级报告导出 | R3-5 | PDF/CSV + 审计 |
| 无 worker | R4-1 | 重启恢复、不重复生成 |
| OTP/邀请无投递 | R4-2 | MailHog/生产 SMTP 收到 |
| 周报无定时 | R4-3 | 每周只生成一份 |
| 无通知中心 | R4-4 | 未读数与已读 |
| 无 Sentry | R4-5 | 测试错误被捕获 |
| 对象存储无备份 | R4-6 | 备份恢复往返 |
| DeepTutor 未生产化 | R5-1 | 干净部署 + outbox + JWT 失效 |
| S3 未生产化 | R5-2 | 签名/生命周期/备份 |
| OpenMAIC 无生成 UI | R5-3 | UI 创建 → worker 轮询 → review |
| livebook 无正式内容 | R5-4 | 正式包 E2E + 安全 |
| 生命周期无 UI | R6-1 | dry-run → apply |
| 无数据导出 | R6-2 | CSV/ZIP + 审计 |
| 无班级/机构报表 | R6-3 | 报表与聚合对账 |
| 支付未开发 | R6-4 | 默认不适用 |
| OCR/VoiceStudio/多语言/小程序 | R7 | 保持关闭 |

---

## 18. 维护规则

- 每开始一个任务：把第 16 节状态改为“进行中”。
- 每完成一个任务：补证据路径、更新第 1 节缺口总表与第 17 节映射。
- 规格变更只改 `DEVELOPMENT-PLAN.md`；本文件只同步顺序、状态与验收证据。
- 任何新增表/接口必须同时更新 RLS、跨租户测试与 Gate 0 计数。
- 每个阶段结束后必须能独立演示；不能演示的阶段视为未完成。
