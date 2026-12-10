# K12 项目剩余开发计划（R0–R6）

| 项目 | 内容 |
|---|---|
| 文档定位 | 在 M0–M4 与 DeepTutor P1–P5 已具备代码与验收报告的基础上，收口多学科、教材库、教师工作台、通知/异步、外部服务生产化与运营能力 |
| 依据 | [WORK-PLAN.md](./WORK-PLAN.md)、[FEATURE-PLAN.md](./FEATURE-PLAN.md)、[DEEPTUTOR-INTEGRATION.md](./DEEPTUTOR-INTEGRATION.md)、[TODO-M3-3-M5.md](./TODO-M3-3-M5.md)、当前代码与 `docs/reports/` 报告 |
| 当前基线 | 2026-11-24；70 张表；170 个测试；诊断会话、复习、家长摘要、三级提示、版本切换、许可门禁与安全加固（含安全负向测试矩阵、本地 SMTP/S3 联调）已落地 |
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

- 注册、校准、判分、掌握度、单元诊断会话、补测、学习路径、三级提示、复习队列、家长摘要与周报。
- 内容版本、审核、发布、版本切换审计、许可双门禁、微课播放器、学习会话与可信时长。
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
| 文档计数与状态过期 | WORK-PLAN 仍写 61 表；实际 67 表 | R0-2 |
| 5000 道新题直接发布，无逐题审核记录 | 已按策略 C 批量审核并记录审核人；练习门禁已收紧；逐题/抽检审核待 R1-5 | R0-3、R1-5 |
| 10 学科只有题库，没有先修边、课标映射 | 已导入 2121 条先修边（1293 hard / 828 soft）；物理/化学孤立点已清零，数学业务孤立点 0（保留 1 个 gate0 测试点）；10 科课标覆盖率均过 80%：数学 97.40%，非数学 86%–100%（AI 预检，待外部教研签字）；非数学仅剩 19 个 KP 无对应课标 | R1-1、R1-2 |
| 诊断补测硬编码数学 | 已按目标知识点学科取补测题，待多学科 E2E 验收 | R1-3 |
| 学习路径硬编码数学 | 已按目标知识点学科写入路径，待多学科 E2E 验收 | R1-3 |
| 多选题不进入练习 | 已加入 `AUTO_GRADABLE_TYPES` 与多选 UI，待判分/E2E 验证 | R1-4 |
| 分学科诊断规则与评测缺失 | 物理/化学已有 20 案例合成基线并通过指标门槛（物理 9 跨年级、化学 8 跨年级），两科数据集均由内部审核人代签，外部教研签字待补 | R1-6 |
| 科学内容教研审核未完成 | M5-3 仍待内容与签字 | R2-6 |
| 错因库未接入诊断 | `misconceptions` 表存在但无 ETL/查询/证据规则 | R1-8 |
| 无复习闭环（PRD REV-001~005） | 已落地：`review_tasks`、间隔调度、队列 API、`/review` 页面 | R1-9 |
| 家长端缺“一句话 / 卡在哪 / 还差多少 / 上周对比” | 已落地：`/api/parent/students/{id}/summary` 与家长周报页聚合块 | R1-10 |
| 家长端缺诊断报告证据明细 | 已落地：最新诊断、目标/根因、作答证据与覆盖范围声明 | R1-11 |
| 诊断是单题即时判断，无会话与恢复 | 已落地：6—12 题会话、1—2 个目标点、回溯≤2 层、进度恢复 | R1-12 |
| 练习没有三级提示 | 已落地：概念/步骤/解析三级，`hintsUsed` 写入证据 | R1-13 |
| 无内容版本切换规则 | 已落地：`version_pinned`、切换审计、发布自动应用 | R1-14 |
| 审核与授权未分离 | 已落地：`license_status` 与发布/取题双门禁 | R1-15 |
| 数据保留期与 AI 标识未落地 | 已落地策略文档与 AI 生成标识 | R1-16 |
| 安全评审 S-01~S-05 未修复 | 已修复题目跨机构读取、提交班级绑定、批注可见性、OpenMAIC 密钥/轮询与外发 | R1-17 |
| 保留期清理与家长导出缺失 | 已落地 worker 清理任务与家长个人数据导出 | R1-18 |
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
| 数学知识点 | 924（taxonomy 870 + 题库 54） |
| 数学先修边 | 1,544（hard 1,219 / soft 325） |
| 全图先修边 | 2,097（hard 1,279 / soft 818），0 环 |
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

**提示**：2026-11-23 已补图：物理 93、化学 37 个孤立知识点按教材 TOC 锚点补 soft 边（`source=kg-fill-v1`）；语文/英语/生物/科学/历史/地理/道德与法治 47 条跨年级 soft 边提升为 hard（`source=owner-approved-rule-v1`，审核人 `lltjyc@gitee.com`）；数学 54 个孤立点按 alias/near 规则补 85 条 soft 边（`source=math-fill-v1`，33 alias / 20 near / 1 个 gate0 测试点排除）。当前 2,097 条边、0 环，物理/化学孤立点均为 0，数学业务孤立点 0、保留 `cnm_gate0_001`，先修覆盖 99.89%；见 [r1-kg-fill-application.json](./reports/r1-kg-fill-application.json)、[r1-math-fill-application.json](./reports/r1-math-fill-application.json)。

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

**P1 高置信度落库（2026-11-24）**：163 条 `confidence_bucket=high` 候选映射（语文 11、英语 57、生物 20、科学 23、历史 14、地理 6、道德与法治 32）按审核人 `lltjyc@gitee.com` 落库，低置信映射由 533 降至 370。覆盖率：生物 24.0%、语文 18.2%、英语 29.2%、地理 12.8%、历史 28.0%、道德与法治 28.0%、科学 25.0%。

**P1 中置信度预审（2026-11-24）**：47 条 `confidence_bucket=medium` 候选逐条给出建议，确认 27 条、拒绝 20 条；确认项以 0.8 置信度落库，低置信映射 370 → 343。覆盖率：生物 32.0%、语文 22.7%、英语 29.2%、地理 14.9%、历史 34.0%、道德与法治 38.0%、科学 30.0%。

**低置信清理（2026-11-24）**：按预审结论删除 20 条非数学低置信映射（备份 `backups/rejected-low-confidence-mappings.csv`），低置信映射 343 → 323；剩余 323 条全部为数学历史遗留，非数学低置信已清零。映射总数 1258 → 1238，非数学覆盖率不变。记录见 [r1-low-confidence-cleanup.json](./reports/r1-low-confidence-cleanup.json)。416 个未映射知识点仍需教研确认。

**数学低置信审核（2026-11-24）**：对 323 条数学低置信映射逐条 AI 复核，确认 166、拒绝 87、保留不确定 70。确认项提升为 0.8，删除 86 条拒绝映射（1 条 AI 置信度 0.8 的拒绝项保留待教研），数学低置信映射 323 → 71。执行中发现 ETL 以 `cs-math-<code>` 新建重复课标，产生 92 条重复课标与 162 条重复映射；已合并回原课标 ID 并删除重复行，ETL 修复为按 `(subject_id, code)` 复用既有课标 ID。数学课标 314 条（修正 541 条跨学科误挂）、映射 914 条，KP 覆盖率 87.88%（812/924），门禁通过。备份：`backups/rejected-math-low-confidence-mappings.csv`、`backups/math-etl-duplicate-mappings.csv`、`backups/math-etl-duplicate-standards.csv`、`backups/math-low-confidence-remaining.csv`。记录见 [r1-math-low-confidence-review.json](./reports/r1-math-low-confidence-review.json)。

**数学低置信清零（2026-11-24）**：对剩余 71 条逐条二次复核，确认 64、拒绝 7、保留不确定 0，数学低置信映射 71 → 0。拒绝项中 3 条存在跨学段更贴切课标（认识线段 → 2.GG.01、尺规作平行线 → 4.GG.21、小数近似数 → 4.NA.12），未自动替换，留教研确认。数学映射 914 → 907，KP 覆盖率 87.45%（808/924），116 个 KP 未映射。备份：`backups/math-low-confidence-71-before.csv`、`backups/rejected-math-low-confidence-71.csv`。证据见 [r1-math-low-confidence-review.json](./reports/r1-math-low-confidence-review.json)。

**数学未映射 KP 对齐（2026-11-25）**：修正 541 条其他学科课标被错误归入 `math` 的问题（按编码前缀回归物理/英语/化学/生物/语文/地理/历史/科学/道德与法治，数学课标 855 → 314，备份 `backups/curriculum-standards-subject-reassign-before.csv`）。对 116 个未映射数学 KP 逐条按学段课标对齐：92 个 KP 新增 104 条映射（53 个题库 KP、14 个初中 taxonomy KP、12 个小学 KP、13 个高中 KP），剩余 24 个为拓展活动、跨学段或 Gate0 测试点。数学映射 907 → 1011，KP 覆盖率 87.45% → 97.40%（900/924），低置信 0。备份 `backups/math-unmapped-kps-before.csv`，证据见 [r1-math-unmapped-kp-alignment.json](./reports/r1-math-unmapped-kp-alignment.json)。

**非数学课标教研确认（2026-11-25）**：对 9 个非数学学科的 420 个未映射 KP 逐条做 AI 语义对齐并落库 586 条映射，覆盖 401 个 KP；各科 `confirmedCoverage`：物理 97.99%、化学 100%、语文 100%、英语 87.50%、生物 86.00%、科学 95.00%、历史 98.00%、地理 100%、道德与法治 100%，10 科全部通过 80% 门禁。剩余 19 个 KP 无对应课标（物理 3、英语 6、生物 7、科学 2、历史 1）；23 条跨学段映射（英语 19、科学 4）待教研确认。导入前映射备份 `backups/nonmath-kp-standards-before.csv`（238 条），重复导入幂等（映射总数保持 1,835 条、低置信 0）。确认 CSV 位于 `data/incoming/standards-review/confirmed-<subject>.csv`；证据见 [r1-nonmath-standards-alignment.md](./reports/r1-nonmath-standards-alignment.md) 与 [r1-nonmath-standards-alignment.json](./reports/r1-nonmath-standards-alignment.json)。本批次为 AI 预检 + 内部审核人记录，不等同于外部教研机构签字。

**化学高中衔接（2026-11-25）**：为打通 R1-6 化学跨年级案例，新增 8 个高中必修知识点（物质的分类及转化、离子反应、氧化还原反应、物质的量、原子结构与元素周期律、化学键、化学反应与能量变化、化学反应的速率与限度），各直接映射到 2017 版高中化学课标条目（置信度 1.0），并补 24 条九年级 → 高一先修边（`source=chem-bridge-v1`，14 hard / 10 soft）。化学 KP 84 → 92、已映射 KP 84 → 92（覆盖率 100%，映射行 140 → 148），全校映射总数 1,835 → 1,843；化学先修边 83 → 107、硬边 8 → 22，孤立点仍为 0。证据见 [r1-chemistry-high-school-bridge.json](./reports/r1-chemistry-high-school-bridge.json)、[r1-chemistry-high-school-edges.json](./reports/r1-chemistry-high-school-edges.json)。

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

**提示**：2026-11-23 已应用 13 条 `textbook-order-v1` 临时 hard 边（物理 5、化学 8）。**2026-11-25 物理补齐**：按当前先修图重新生成 20 个案例（ready 5 / insufficient_evidence 6 / review 5 / no_issue 4），跨年级 9 个，数据集 manifest `gatePassed=true`、`crossGradePassed=true`、`signedOff=true`（内部审核人 `lltjyc@gitee.com` 代签），评测 Top-1/Top-3/abstention/no_issue/review 均为 1.0；单科上线证据见 [r1-subject-onboarding-physics.json](./reports/r1-subject-onboarding-physics.json)。**2026-11-25 化学补齐**：新增 8 个高中必修 KP 与 24 条跨学段先修边后，化学重新生成 20 个案例（ready 6 / insufficient_evidence 5 / review 5 / no_issue 4），跨年级 8 个（全部为九年级先修 → 高一目标），数据集 manifest 同样 `gatePassed=true`、`crossGradePassed=true`、`signedOff=true`（内部审核人代签），评测各项指标 1.0。`db:subject-readiness` 已修复为按 `1.0-<subject>` 统计案例数，物理与化学均为 READY。外部教研签字仍需单独完成，见 [r1-subject-cases-physics.json](./reports/r1-subject-cases-physics.json)、[r1-subject-eval-physics.json](./reports/r1-subject-eval-physics.json)、[r1-subject-cases-chemistry.json](./reports/r1-subject-cases-chemistry.json)、[r1-subject-eval-chemistry.json](./reports/r1-subject-eval-chemistry.json)。其余学科尚未生成诊断案例。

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

**提示**：新增 `scripts/subject-onboarding.mjs`（`pnpm subject:onboarding -- --subject=physics`）汇总就绪度、诊断案例、评测、多学科 E2E、内容审核与开关回归报告，输出单科证据。2026-11-25 物理证据 [r1-subject-onboarding-physics.json](./reports/r1-subject-onboarding-physics.json) 显示 11 项门禁全部通过（题库审核 100%、先修覆盖 100%、课标覆盖 97.99%、20 案例 / 9 跨年级、评测 1.0、E2E 7/7、内部审核人签字、开关关闭 3/3 返回 403、开关开启 3/3 成功），阻塞项为空；仅剩提醒事项：外部教研签字未完成、`FEATURE_SUBJECT_PHYSICS` 默认关闭。开关回归使用 `scripts/subject-switch-regression.mjs`，证据见 [disabled](./reports/r1-subject-switch-regression-physics-disabled.json)、[enabled](./reports/r1-subject-switch-regression-physics-enabled.json)。打开开关前仍需外部教研签字。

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

### R1-9 复习闭环（PRD REV-001 ~ REV-005）

**目标**：练习后自动生成复习任务，按 1/3/7/14/30/60 天调度，并支持“仍不理解”降级。

**实现要点**：

- 新表 `review_tasks`：每个学生每个知识点只保留一条 `pending` 任务；完成后保留下一条与历史记录。
- 领域规则 `packages/domain/src/review.ts`：
  - 基础 1 → 3 → 7 → 14 天；连续 3 次独立正确进入 30 → 60 天，上限 60；
  - 提示后正确回退一档；答错回到 1 天；
  - 连续 3 次未通过进入 `needs_help`，提示更换学习形式或请教师帮助。
- 练习提交后按题目主知识点自动入队；`context=review` 的作答完成当前任务并生成下一条。
- API：`GET /api/review/queue`、`POST /api/review/tasks/{id}/still-unclear`。
- 页面 `/review`：今日到期、未到期、最近复习与掌握状态文字说明。

**验收**：

- `pnpm exec vitest run packages/domain/test/review.test.ts` 通过；
- `pnpm typecheck`、`pnpm lint`、`pnpm build`、`pnpm gate0:smoke` 通过；
- 练习后 `review_tasks` 自动生成；`still-unclear` 返回下一到期时间且失败次数递增。

**证据**：`packages/domain/test/review.test.ts`、`infra/db/migrations/0013_review_tasks.sql`、`docs/REMAINING-WORK-PLAN.md` 本次变更。

**依赖**：R1-3、R1-7。

---

### R1-10 家长端一句话摘要（PRD PAR-001 ~ PAR-004）

**目标**：家长在 2 分钟内看到“掌握了什么、卡在哪、还差多少、这周有没有进展”。

**实现要点**：

- 新 API `GET /api/parent/students/{id}/summary`，只对已绑定且已授权的家长开放。
- 聚合掌握度、作答证据、路径完成记录与复习队列；不返回学生对话正文。
- 一句话结论最多三句；补学时长输出区间，证据不足时明确“不可靠”。
- 上周无基线时不显示变化数字；连续失败 3 次产生异常提醒。

**验收**：

- 已授权家长返回 200；未绑定/未授权返回 404；
- 无证据学生返回“先完成一次诊断或练习”，不编造时长；
- `packages/domain/test/parent-summary.test.ts` 通过。

**证据**：`apps/web/lib/parent-summary-service.ts`、`apps/web/app/api/parent/students/[id]/summary/route.ts`、`packages/domain/test/parent-summary.test.ts`。

**依赖**：R1-9、家长授权链路。

---

### R1-11 家长端诊断报告（PRD PAR-002）

**目标**：让家长看到“卡在哪、为什么这么判断、覆盖到哪一层”，而不是一个结论。

**实现要点**：

- 新 API `GET /api/parent/students/{id}/diagnoses/latest`。
- 返回：诊断状态、目标知识点、根因知识点、待补测知识点、作答证据摘要、覆盖层数声明。
- 覆盖层数超过 2 层时如实标注“超过产品展示上限”，不伪装成 2 层。
- 不返回完整对话正文；题目只给截断题干与作答结果。

**验收**：

- 已授权家长返回 200；未授权返回 404；
- 有诊断时返回目标/根因/证据；无诊断时给出明确空态；
- 家长周报页可展开看到最近 3 条证据。

**证据**：`apps/web/lib/parent-diagnosis-service.ts`、`apps/web/app/api/parent/students/[id]/diagnoses/latest/route.ts`。

**依赖**：R1-10、诊断证据链路。

---

### R1-12 诊断会话化（PRD DIA-001 ~ DIA-009）

- 新表 `diagnostic_sessions`、`diagnostic_session_items`，RLS 按学生访问关系隔离。
- 一次锁定 1—2 个目标知识点，题量上限 12，回溯深度上限 2，回溯题预算 40%。
- 答错时沿 hard 先修边补测；达到最大题数、证据充分或无题可出时结束并记录原因。
- 同一学生同一学科只保留一个进行中会话，重复创建返回原会话，支持中途退出恢复。
- API：`POST/GET /api/diagnostic-sessions`、`responses`、`finish`、`report`；页面 `/diagnosis` 与 `/diagnosis/session/{id}`。

**证据**：`packages/domain/test/diagnostic-session.test.ts`（10/10）、`infra/db/migrations/0014_diagnostic_sessions.sql`。

### R1-13 三级提示（PRD PRAC-002）

- `questions.hints` 支持教师配置两级提示；未配置时使用不泄露答案的兜底提示。
- 第三级完整解析沿用 `solution`，作答后才展示。
- 练习提交携带 `hintsUsed`；提示后正确不计为独立正确。

**证据**：`packages/domain/test/hints.test.ts`（4/4）、`infra/db/migrations/0015_question_hints.sql`。

### R1-14 内容版本切换（PRD PATH-005 / TEACH-006）

- `learning_path_items.version_pinned` 标记继续旧版本的任务。
- `content_version_transitions` 记录每次切换的任务、学生、操作者、模式与原因。
- 发布新版本自动应用“已开始继续旧版、未开始指向新版”；教师可通过 API 强制切换。

**证据**：`packages/domain/test/content-version.test.ts`（4/4）、`infra/db/migrations/0016_content_version_transitions.sql`。

### R1-15 许可双门禁（PRD §14）

- `questions.license_status` 与 `content_items.license_status` 独立于审核状态。
- 个人/非商业试点允许 `valid` 与 `noncommercial`；商业形态只允许 `valid`。
- 发布内容、练习取题、诊断取题都必须通过授权状态检查。
- 内容管理页可更新授权状态；题目审核通过时按来源写入授权状态。

**证据**：`packages/domain/test/license.test.ts`（5/5）、`infra/db/migrations/0017_license_status.sql`。

### R1-16 数据保留与 AI 标识（PRD §13.5、§11.2）

- 新增 [DATA-RETENTION.md](./DATA-RETENTION.md)：保留期、删除 SLA、备份轮转与未成年人规则。
- 第 7 节已整理 12 项法务确认清单与签字栏，法务可直接逐项确认。
- 学生微课页对 `source=ai` 的内容显示“AI 生成”标识。
- `users.age_band` 已区分 14 周岁分界；自动到期清理与家长个人导出见 R1-18。

### R1-17 安全评审 P0 加固

- 题目读取统一校验“平台题或本机构题 + 可见性 + 授权状态”，禁止跨机构 UUID 读取答案/解析。
- 作业批改必须绑定作业所属班级，不能仅凭“教过该学生”跨班批改。
- 批注按 private/guardian/teacher 矩阵裁剪；只有作者可修改或删除。
- OpenMAIC `secretRef` 只允许 `OPENMAIC_*` 白名单变量；`pollUrl` 强制与上游同源，阻断凭据外发。
- 侧栏改为可滚动，修复底部导航文字溢出到浅色背景导致的对比度问题。
- 安全负向测试矩阵（4 个文件、12 个用例）：跨机构题目 UUID、跨机构作业取题、跨班级批改、批注可见性、教材检索隔离。
- 负向测试发现并修复真实缺陷：`rls_attempt_annotations_select` 原先用批注作者判断学生访问，导致学生本人看不到批注、监护人被误拒；改为按 attempt 所属学生判断，并移除管理员全域读取。监护人可见性依赖 `consents` 授权记录，测试 fixture 已覆盖该链路。

**证据**：`question-visibility-security.test.ts`（3/3）、`assignment-grading-security.test.ts`（2/2）、`annotation-visibility.test.ts`（5/5）、`textbook-search-isolation.test.ts`（2/2）、`content-transition.test.ts`、`packages/domain/test/openmaic.test.ts`（18/18）、`guardian-e2e`（26/26）、`content-e2e`（24/24）。

### R1-18 保留期清理与家长导出

- worker 新增 `retention_cleanup`：审计日志 180 天、已读通知 90 天、完成任务记录 30 天；学习证据 24 个月去标识化（作答原文清空、事件属性清空、批注软删除）；支持 dry-run。
- 新增 `GET /api/parent/students/{id}/export`，导出掌握度、作答摘要、复习任务与诊断结论（不含原始答案）。
- 家长周报页增加“导出学习数据”入口。

**证据**：`packages/db/src/worker.ts`、`apps/web/lib/parent-export-service.ts`、`docs/DATA-RETENTION.md`。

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

**当前实现（2026-11-24）**：

- 迁移 `0018_textbook_search.sql`：`content_chunks.content` 增加 `pg_trgm` GIN 索引。
- `GET /api/textbook/search?q=&subject=&limit=`：返回章节、教材、页码、摘要与相似度；只检索平台教材与本机构教材。
- `/textbook?q=` 增加搜索框与结果列表；实测“光”命中物理八年级上册“光现象”。
- 未接入 embedding；该 API 作为稳定降级路径，后续可替换为向量检索。

**后续增强**：

- `content_chunk_embeddings(chunk_id, embedding vector, model, dim)` 与 embedding 任务。
- 30 条“问题 → 正确章节”标注集，Recall@5 ≥80%。
- 未配置 AI 时保持关键词检索，不返回 503。

**验收**：`/api/textbook/search` 返回 200；空查询 400；跨机构教材不可见；页面可打开结果。

**依赖**：R2-1；embedding 为后续增强，不阻塞关键词检索。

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

**本地技术审核与发布（2026-11-24）**：物理「密度的计算」与化学「分子和原子」分别完成：教材章节微课草稿 → 教研修订版本 → 提交审核 → 审核通过 → 发布，共 14/14 检查通过。微课由模板降级生成（AI 调用失败），审核人沿用项目负责人指定的 `lltjyc@gitee.com`；技术链路完成，仍待外部教研机构复核签字。证据见 [r2-science-content-review.json](./reports/r2-science-content-review.json)。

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

**联调结果（2026-11-24）**：本地 fake SMTP 完整跑通 EHLO/MAIL FROM/RCPT TO/DATA；OTP 与家长邀请邮件均到达，正文包含验证码/邀请链接；未配置 SMTP 或未开启投递时按降级返回。短信适配器仍为可选、未接入运营商。

**验收**：`apps/web/test/mailer-smtp.test.ts`（4/4）。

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

**实现要点**（以实际代码为准）：

- `apps/web/scripts/s3-backup.mjs`：ListObjectsV2 全量导出到本地目录，manifest 记录 key/size/etag/sha256。
- `--restore=<dir>` 按 manifest 校验 sha256 后回传；`--dry-run` 只统计对象数；未配置 S3 以退出码 2 结束。
- `safePath` 拒绝 `..` 越界键，阻断备份/恢复路径穿越。
- 保留策略仍由 `s3:cleanup` 负责，备份脚本不删除对象。

**联调结果（2026-11-24）**：本地 S3 兼容服务完成 2 个对象（含中文键）备份 → 清空 bucket → 恢复 → sha256 校验；越界 manifest 被拒绝。

**验收**：`apps/web/test/s3-backup.test.ts`（3/3）。

**证据**：`docs/reports/r4-s3-backup.json`。

**依赖**：R5-2（正式 S3）；本地 S3 兼容服务已完成先行验证。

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

**本地真实联调（2026-11-24）**：DeepTutor v1.7.2 源码 + venv，后端 8010 / Web 3020 / 主应用 3000。

- 同步/权益/事件/内容 E2E 20/20，新增 SSO 票据重放 401。
- 删除链路 12/12，新增删除后旧 `dt_token` 401。
- 设置页 6/6。
- 修复：`decode_token` 在用户记录不存在时立即拒绝；`sso.py` 消费 `jti`，同一票据不可重放。
- 仍待：正式 HTTPS/Cookie Secure/CORS 域名、多 worker 的 jti 共享存储、DeepTutor 备份加密与密钥托管。

**架构决策**：DeepTutor 同步为 DeepTutor 主动拉取快照，主应用不推送同步事件；账号删除在主应用侧失败即中止删除（fail-closed），不会残留 DeepTutor 账号。因此未引入 `outbox_events`；若后续改为推送模型，再补 outbox 与 worker 重试。

**验收**：`node scripts/deeptutor-sync-dt-e2e.mjs`（20/20）、`node scripts/deeptutor-user-delete-e2e.mjs`（12/12）、`node scripts/deeptutor-k12-settings-e2e.mjs`（6/6）。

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

**本地真实 S3 验收（2026-11-24）**：s3rver 真实 HTTP 服务完成 12/12：创建 bucket、上传/下载、前缀隔离、签名 URL 可读、到期 403、备份 → 清空 → 恢复 → 内容一致。正式云 S3 仍需凭据、IAM 最小权限、生命周期、域名与 CORS。

**验收**：`node scripts/s3-production-e2e.mjs`（12/12）。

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

**本地真实联调（2026-11-24）**：OpenMAIC 1.5.0-rc.2 本地实例（3001）完成真实成功路径：health、工作区、绑定、素材上传、单场景生成 5/5；生成 `contentId=63641992-9ed6-4afa-8b88-7426832f9153`，状态 `review`，classroom `http://127.0.0.1:3001/classroom/stage-RbfB6iFD8F2x`。另一条 8 幕生成在第 4 幕收到上游模型 HTTP 500 并自动重试，失败路径与重启接管均已观测。正式网络/TLS/出网策略随 R5-2。

**验收**：UI 创建真实生成 → worker 轮询 → 成功/警告 → 内容 `review`；失败注入与重启恢复通过；A/B owner 隔离。

**证据**：`docs/reports/r5-openmaic-retry.json`、`docs/reports/m3-3-real-openmaic.json`。

**依赖**：R4-1、R5-2（转存）。

---

### R5-4 livebook 正式内容包

**实现要点**：

- 独立 origin 与 TLS；主站 Cookie 不发送到该域。
- 内容包 manifest：版本、文件、必要交互 ID、媒体资源；短期签名 URL。
- 校验：`origin/source/session/lesson/version/递增 seq`；不支持的旧内容只显示“已打开”。
- CSP：`frame-src` 白名单、`object-src 'none'`、`frame-ancestors 'none'`。
- 浏览器矩阵：Chrome/Edge/Safari；弱网/离线。

**本地真实内容检查（2026-11-24）**：livebook Vite 站启动正常；`public/books` 含物理/化学/地理 12 册 `book.json`；浏览器实测书架、物理八上打开、目录面板均正常。

**本地真实事件契约（2026-11-24）**：livebook 增加 `src/k12-bridge.js` 并在入口页独立加载，真实物理活页完成 `lesson.started/progress/completed`；主应用接受事件并完成课时，4/4 通过（`docs/reports/r5-livebook-real.json`）。真实 3D 应用在 `sandbox=allow-scripts` 下因 `localStorage` 安全错误降级为错误卡，但事件桥不受影响；正式内容包需做沙箱兼容或由部署方配置。伪造/重放/缺失必要交互与离线降级仍由 fake 夹具 10/10 覆盖。

**验收**：正式内容包 E2E；伪造事件/重放/跨用户 session 全部拒绝；离线降级与恢复通过。

**证据**：`docs/reports/r5-livebook-content.json`、`docs/reports/r5-livebook-real.json`、`docs/reports/m5-livebook-security.json`。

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
| 各学科课标条目 | R1-2 | 9 个非数学学科已从教育部公开 PDF 生成待审候选；数学低置信 0，覆盖率 97.40%，24 个 KP 与 3 条跨学段候选待教研 |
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
| R1 | R1-2 学科课标映射 | P0 | 进行中（10 科全部过 80% 门禁：数学 97.40%，非数学 86%–100%；非数学剩余 19 个未映射 KP、23 条跨学段映射待教研；数学 24 个 KP 与 3 条跨学段候选待教研；待外部教研签字） | `r1-nonmath-standards-alignment.json`、`r1-p0-standards-application.json`、`r1-p1-standards-application.json`、`r1-p1-medium-review.json`、`r1-low-confidence-cleanup.json`、`r1-math-low-confidence-review.json`、`r1-math-unmapped-kp-alignment.json`、`r1-multi-subject-standards.json` |
| R1 | R1-3 去数学硬编码 | P0 | 完成 | `docs/reports/r1-multi-subject-e2e.json`（21/21） |
| R1 | R1-4 多选与题型统一 | P0 | 完成 | 106 个单测通过 |
| R1 | R1-5 题库审核与发布门禁 | P0 | 完成 | `docs/reports/r1-question-review.json`（6/6） |
| R1 | R1-6 分学科诊断评测 | P0 | 物理、化学达标（各 20 案例；物理 9 跨年级、化学 8 跨年级，均由内部审核人代签，外部教研签字待补）；其余学科待补案例 | `r1-hard-edge-application.json`、`r1-subject-eval-{physics,chemistry}.json`、`r1-subject-cases-{physics,chemistry}.json`、`r1-chemistry-high-school-{bridge,edges}.json` |
| R1 | R1-7 学科练习/诊断上线门禁 | P0 | 完成（物理单科证据 11/11 通过，含开关回归；外部教研签字待完成） | `docs/SUBJECT-ONBOARDING.md`、`r1-subject-readiness.json`、`r1-subject-onboarding-physics.json`、`r1-subject-switch-regression-physics-{disabled,enabled}.json` |
| R1 | R1-8 错因库接入 | P2 | 完成 | `docs/reports/r1-misconceptions.json`（6/6）、`r1-misconceptions-etl.json` |
| R1 | R1-9 复习闭环 | P0 | 完成 | `packages/domain/test/review.test.ts`（10/10）、`infra/db/migrations/0013_review_tasks.sql`、`/review` |
| R1 | R1-10 家长端一句话摘要 | P0 | 完成 | `packages/domain/test/parent-summary.test.ts`（7/7）、`/api/parent/students/{id}/summary` |
| R1 | R1-11 家长端诊断报告 | P0 | 完成 | `apps/web/lib/parent-diagnosis-service.ts`、`/api/parent/students/{id}/diagnoses/latest` |
| R1 | R1-12 诊断会话化 | P0 | 完成 | `diagnostic-session.test.ts`（10/10）、`0014_diagnostic_sessions.sql` |
| R1 | R1-13 三级提示 | P0 | 完成 | `hints.test.ts`（4/4）、`0015_question_hints.sql` |
| R1 | R1-14 内容版本切换 | P0 | 完成 | `content-version.test.ts`（4/4）、`0016_content_version_transitions.sql` |
| R1 | R1-15 许可双门禁 | P0 | 完成 | `license.test.ts`（5/5）、`0017_license_status.sql` |
| R1 | R1-16 数据保留与 AI 标识 | P1 | 完成 | `docs/DATA-RETENTION.md`、`/learn` AI 标识 |
| R1 | R1-17 安全评审 P0 加固 | P0 | 完成 | 4 个安全负向测试文件（3/3、2/2、5/5、2/2）、`openmaic.test.ts`（18/18）、guardian 26/26、content 24/24 |
| R1 | R1-18 保留期清理与家长导出 | P1 | 完成 | `packages/db/src/worker.ts`、`parent-export-service.ts` |
| R2 | R2-1 教材正文全量解析 | P1 | 完成（数学/物理/化学 3 本） | `docs/reports/r2-textbook-content-*.json` |
| R2 | R2-2 教材阅读器 | P1 | 完成 | `docs/reports/r2-textbook-reader.json`（7/7） |
| R2 | R2-3 教材检索/RAG | P2 | 完成（关键词基线） | `docs/reports/r2-textbook-rag.json`、`/api/textbook/search` |
| R2 | R2-4 AI 微课草稿 | P1 | 完成（模板降级） | `docs/reports/r2-ai-micro-lesson.json`（3/3） |
| R2 | R2-5 教材映射人工确认 | P1 | 完成 | `docs/reports/r2-textbook-mappings.json`（5/5） |
| R2 | R2-6 科学内容教研审核 | P1 | 进行中（物理/化学微课修订→审核→发布 14/14；待外部教研签字） | `docs/reports/r2-science-content-review.json` |
| R3 | R3-1 班级学情聚合 API | P1 | 完成 | `docs/reports/r3-teacher-analytics.json` |
| R3 | R3-2 热力图 | P1 | 完成 | 同上 |
| R3 | R3-3 共性错题 | P1 | 完成 | 同上 |
| R3 | R3-4 备课建议 | P1 | 完成（规则推荐） | 同上 |
| R3 | R3-5 班级报告导出 | P2 | 完成（CSV） | 同上 |
| R4 | R4-1 Worker/队列 | P1 | 完成 | `packages/db/src/worker.ts` |
| R4 | R4-2 邮件/短信 | P1 | 完成（本地 SMTP 联调 4/4；短信可选未接入） | `apps/web/test/mailer-smtp.test.ts`、`docs/reports/r4-mail-otp.json` |
| R4 | R4-3 周报定时 | P1 | 完成 | `docs/reports/r4-weekly-scheduler.json`（72/72，重复执行不重复推送） |
| R4 | R4-4 站内通知 | P2 | 完成 | `docs/reports/r4-notifications.json`（9/9） |
| R4 | R4-5 Sentry | P1 | 完成（轻量 Envelope，无 DSN 自动禁用） | `docs/reports/r4-observability.json`（13/13） |
| R4 | R4-6 对象存储备份 | P1 | 完成（本地 S3 roundtrip 3/3） | `apps/web/test/s3-backup.test.ts`、`docs/reports/r4-s3-backup.json` |
| R5 | R5-1 DeepTutor 生产化 | P1 | 进行中（本地真实部署 20/20、12/12、6/6；待正式 HTTPS/CORS） | `docs/reports/r5-deeptutor-production.json`、`deeptutor-sync-dt-e2e.json`、`deeptutor-user-delete-e2e.json` |
| R5 | R5-2 S3 正式环境 | P1 | 进行中（本地 S3 兼容服务 12/12，含签名 URL 到期；待正式云凭据） | `docs/reports/r5-s3-production.json` |
| R5 | R5-3 OpenMAIC 生产接入 | P2 | 完成（真实实例 5/5；生成成功进入 review；失败/重启已观测） | `docs/reports/r5-openmaic-retry.json`、`docs/reports/m3-3-real-openmaic.json` |
| R5 | R5-4 livebook 正式内容包 | P2 | 完成（本地真实事件契约 4/4 + 安全/离线夹具 10/10；正式 TLS/CSP/Safari 待部署） | `docs/reports/r5-livebook-real.json`、`docs/reports/m5-livebook-security.json` |
| R6 | R6-1 生命周期 UI | P2 | 完成 | `docs/reports/m3-5-lifecycle-drill.json`（19/19） |
| R6 | R6-2 机构数据导出 | P2 | 完成（班级 CSV + 机构 CSV） | `docs/reports/r6-org-reports.json` |
| R6 | R6-3 班级/机构报表 | P2 | 完成 | `docs/reports/r6-org-reports.json`（2/2） |
| R6 | R6-4 支付/订单 | N/A | 不适用 | 保留 entitlements |
| R6 | R6-5 套餐/订阅 UI | N/A | 不适用 | 随 R6-4 |

> 2026-11-24 执行快照：R0、R1-1/R1-3/R1-4/R1-5/R1-7/R1-8/R1-9/R1-10/R1-11/R1-12/R1-13/R1-14/R1-15/R1-16/R1-17/R1-18、R2-1/R2-2/R2-3/R2-4/R2-5、R3、R4-1/R4-2/R4-3/R4-4/R4-5/R4-6、R5-3（本地真实实例 5/5）、R6-1/R6-2/R6-3 已完成；部分完成 R1-2（P0 49 + P1 高置信 163 + 中置信 27 已落库；非数学低置信清零；剩余 323 条数学低置信）、R1-6（13 条临时 hard 边已导入）、R2-6（物理/化学微课修订→审核→发布 14/14，待外部教研签字）、R5-1（本地真实部署 20/20、12/12、6/6；待正式 HTTPS/CORS）、R5-2（本地 S3 兼容服务 12/12；待正式云凭据）、R5-4（真实事件契约 4/4；正式 TLS/CSP/Safari 待部署）。
>
> 2026-11-25 进展：R1-2 非数学 9 科完成 AI 预检落库（586 条映射，覆盖 401/420 个原未映射 KP），10 科 `confirmedCoverage` 全部过 80%（数学 97.40%，非数学 86%–100%）；映射总数 1,835、低置信 0。剩余 19 个 KP 无对应课标、23 条跨学段映射待教研确认，外部教研签字仍未完成。
>
> 2026-11-25 R1-6 物理：按当前先修图重新生成 20 个诊断案例，跨年级 9 个（较此前 5 个提升），内部审核人 `lltjyc@gitee.com` 代签，评测 Top-1/Top-3/abstention/no_issue/review 均为 1.0；新增 R1-7 单科证据 [r1-subject-onboarding-physics.json](./reports/r1-subject-onboarding-physics.json)，11 项门禁全部通过，E2E 7/7。
>
> 2026-11-25 R1-7 物理开关回归：关闭 `FEATURE_SUBJECT_PHYSICS` 时练习取题、诊断会话、学习路径均返回 403 `FORBIDDEN`（3/3）；开启后练习取题 200（2 道）、诊断会话 201、学习路径 200（5 项）（3/3）。证据见 [disabled](./reports/r1-subject-switch-regression-physics-disabled.json)、[enabled](./reports/r1-subject-switch-regression-physics-enabled.json)。
>
> 2026-11-25 R1-6 化学：新增 8 个高中必修 KP（映射 2017 课标）与 24 条九年级 → 高一先修边，化学 KP 92、先修边 107（硬边 22）、课标覆盖 100%；重新生成 20 个诊断案例，跨年级 8 个，内部审核人 `lltjyc@gitee.com` 代签，评测各项指标 1.0。`subject-readiness` 修复非数学案例统计口径后，化学与物理均为 READY（生物/语文/英语/地理/历史/道德与法治/科学仍缺诊断案例，数学待题库审核）。两科外部教研签字仍待补。
>
> 2026-11-30 生产就绪：新增 `pnpm prod:preflight`（配置、RLS 基线、用户删除函数、构建产物、健康检查、安全响应头、备份新鲜度）；生产构建补齐 HSTS、Permissions-Policy、X-Frame-Options，OTP 限流改用 X-Forwarded-For 最后一跳；私有化安装与测试库补装 `guardian_inviter_policy.sql`、`user_lifecycle.sql`。本地生产构建 + 3100 端口冒烟、预检（18 项 PASS / 3 条部署建议）与离线验收（14 项 PASS）通过，证据 `docs/reports/production-preflight.json`、`private-offline-report.json`、`backup-restore-report.json`。正式 S3/SMTP、DeepTutor HTTPS/CORS 与 livebook TLS 仍待外部凭据与域名。
>
> 2026-11-30 设置中心：补齐邮箱修改与自助注销。新邮箱 OTP 绑定当前用户（`email_change`），邮箱写入经 `app_change_user_email` 受控函数（users.email 无直接 UPDATE 权限）；自助注销使用 `account_delete` OTP，阻断教学资产与机构唯一所有者，删除后清理个人工作区和 Cookie。迁移 `0020_account_self_service.sql`，RLS 函数 `self_service.sql`；单测 5/5、设置页浏览器验收 9/9、全量 293 用例通过。
>
> 外部服务：本地真实 DeepTutor v1.7.2（8010/3020）完成同步、删除、设置页联调；真实 OpenMAIC 1.5.0-rc.2（3001）完成 health/工作区/绑定/素材上传并启动真实生成；真实 livebook 内容站（5188）浏览器验证通过；本地 S3 兼容服务（4568）完成签名 URL、前缀隔离与备份恢复验收。R4-2 使用本地 fake SMTP，正式基础设施仍待外部凭据。
>
> R5-1 安全修复：DeepTutor `decode_token` 在用户记录不存在时立即拒绝，删除后旧 `dt_token` 返回 401；SSO `sso.py` 消费 `jti`，同一票据重复使用返回 401。
>
> 安全验收：全量 `pnpm test` 28 个文件、170 个用例通过；`pnpm typecheck`、`pnpm lint` 通过；`pnpm gate0:smoke` 70 表 / 70 RLS / 121 策略 / 跨租户隔离全部 PASS。R1-17 新增 4 个安全负向测试文件，并据测试结果修复批注 RLS 策略。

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
