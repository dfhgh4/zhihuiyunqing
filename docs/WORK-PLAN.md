# K12 教育项目 — 完整开发计划（M0–M5）

| 项目 | 内容 |
|---|---|
| 依据 | [DEVELOPMENT-PLAN.md](./DEVELOPMENT-PLAN.md) v2.2.6 |
| 项目形态 | 单产品、双工作区（personal / institution），企业级实现，个人自用 |
| 首发范围 | 初中数学七年级上册，学生诊断闭环 |
| 版权前提 | 不考虑版权与商用许可；上游资产仅记录来源和版本 |
| 更新日期 | 2026-11-16 |
| 执行原则 | 先闭环、后扩展；先规则、后 AI；先数据正确、后体验丰富 |

> 本文件是路线与执行计划；表结构、API、算法细节以 `DEVELOPMENT-PLAN.md` 为准。
> 每个任务必须有验收命令或证据文件，未附证据不算完成。
> 状态标记：`待开始` / `进行中` / `完成` / `不适用`。

---

## 0. 计划定位

三层文档分工：

| 层次 | 文件 | 回答什么问题 |
|---|---|---|
| 规格 | `DEVELOPMENT-PLAN.md` | 表怎么建、接口怎么定义、算法怎么算、边界是什么 |
| 路线 | 本文件 | 先做什么、后做什么、做到什么程度算完成 |
| 任务 | 项目管理工具 / 本文件任务卡 | 今天具体改哪些文件、跑什么命令 |

完整项目按 M0 → M5 推进，但每一阶段都可以独立停下并保留可用成果：

- 完成 M1：个人学生诊断闭环可用。
- 完成 M2：有微课、学习时长和家长报告。
- 完成 M3：有班级、作业、教师端和互动课生成。
- 完成 M4：有支付、权益、机构运营和私有化部署。
- 完成 M5：扩展到科学学科和 livebook 互动内容。

个人自用模式下，建议顺序为 **M0 → M1 → M2 → M3（可选）→ M4 私有化/备份 → M5（可选）**；支付模块可跳过或最后做。

---

## 1. 项目定义与边界

### 1.1 一句话定位

诊断驱动的 K12 学习与教学引擎：学生找到薄弱点并补上，教师看到班级共性错因并快速备课。

### 1.2 核心闭环

```text
注册/工作区 → 校准 → 答题 → 判分 → 掌握度
                              ↓
                        错题诊断 → 候选根因 → 补测
                              ↓
                        学习路径 → 练习 → 周报
```

### 1.3 第一版必须成立的产品承诺

- 正确答案不误诊。
- 没有证据时返回“无法判断”或推荐补测，不强行给根因。
- 掌握度 `unknown` 不等于 0，也不默认 0.2/0.3。
- 所有学习数据按 `org_id` 隔离。
- 已发布内容不可变，修改必须生成新版本。
- AI 只解释规则结果，失败不阻塞诊断主流程。

### 1.4 明确不做

- 通用 AI 聊天产品。
- 题库堆砌、无知识点映射的题目。
- 学校教务系统（排课、考勤、审批）。
- 第一版小程序原生、拍照 OCR、多语言。
- 自研大模型训练。
- 未经验证的“一次错题精确找到根因”。

---

## 2. 当前基线

### 2.1 已完成

| 项 | 证据 |
|---|---|
| Monorepo / Next.js / TypeScript strict | `package.json`、`pnpm-workspace.yaml`、`apps/web` |
| PostgreSQL 16 + pgvector（WSL，端口 55432） | `pnpm db:check` → 65 表 |
| 65 表迁移、108 条 RLS 策略 | `pnpm gate0:smoke` 全 PASS |
| Drizzle schema/relations 反向生成 | `packages/db/src/schema.ts`、`relations.ts` |
| taxonomy ETL | 870 KP / 1,459 边 / 3,621 题；七上 61 / 102 / 266 |
| ETL 覆盖报告 | `docs/reports/taxonomy-etl-report.json` |
| Gitee 仓库 | `https://gitee.com/lltjyc/k12`，master 已推送 |
| A4 CI 与测试基线 | `infra/scripts/ci.sh`、`db-test-reset.sh`、`vitest.config.ts`；62 个测试通过 |
| A5 日志与请求上下文 | `apps/web/lib/logger.ts`、`request-context.ts`、`http.ts` |
| B1 Auth、personal org、运行时 RLS | `apps/web/lib/auth.ts`、`tenant.ts`；`k12_app` 受 RLS 约束，跨租户测试通过 |
| B2 判分、attempt 幂等、练习 | `packages/domain/src/grading.ts`、`apps/web/lib/attempt-service.ts`、`/api/attempts`、`/api/practice/questions` |
| B3 校准入口 | `/api/onboarding/calibration`，5 道跨章节题 |
| C1 掌握度与快照 | `packages/domain/src/mastery.ts`、`mastery-service.ts`、`/api/mastery` |
| C2 周报 | `apps/web/lib/report-service.ts`、`/api/reports/weekly` |
| D1 诊断、补测、abstention | `packages/domain/src/diagnosis.ts`、`diagnosis-service.ts`、诊断/补测/evaluate API |
| E1 学习路径 | `packages/domain/src/path.ts`、`path-service.ts`、`/api/learning-path` |
| E2 学生最小 UI | `/login`、`/onboarding`、`/path`、`/practice/[kpId]`、`/diagnosis/[id]`、`/report` |
| M2-1 内容 | 内容版本/审核/发布 API、`/internal/content`，版本不可变 E2E |
| M2-2 播放器 | `/learn/[lessonId]`、学习会话事件、可信时长/暂停/完成门槛 |
| M2-3 家长 | `guardian-service.ts`、家长邀请/接受/撤回、`/guardian`、`/parent/reports`；撤回立即失效 |
| M2-4 审核 | 内容 `source`/`license`、审核队列筛选、迁移 0005 |
| G0-2 教研复核 | `docs/reports/g0-2-review.csv` 40/40 签字；刘天驰 2026-11-18；`pnpm review:g0-2` PASS |
| G0-3 契约 | `docs/OPENMAIC-CONTRACT.md`、`packages/domain/src/openmaic.ts`、15 项单测 |
| M4 私有化 | `private-install.sh`、`offline-verify.mjs`、`private-package.sh`、`RUNBOOK-PRIVATE-DEPLOY.md`；离线验收 PASS |
| M3-1 跨租户隔离 | 迁移 0006 复合外键、`m3_policies.sql`、`app_write_audit`；`pnpm m3:isolation` 14 项通过 |
| M3-2 学号与班级作业 | 学号+激活码/密码登录、机构工作区、班级/成员/邀请、作业创建→发布→提交→批改；`scripts/teacher-e2e.mjs` 36 项通过；`/teacher`、`/assignments`、`/student-login` |
| M3-4 审计/支持/PIA | `/api/admin/audit` 与 `/admin/audit`；家长授权审计触发器；激活码重发；`pnpm support:drill` 13 项；`docs/RUNBOOK-SUPPORT.md`、`docs/PIA-DATA-FLOW.md` |
| M3-5 学校生命周期 | 升班/转班/教师交接 dry-run API；`pnpm lifecycle:drill` 19 项；`docs/reports/m3-5-lifecycle-drill.json` |
| M4 权益/状态/申诉 | `app_consume_entitlement` 原子配额、`/admin` 权益后台、`/status`、内容申诉 API 与页面；`pnpm m4:drill` 12 项；支付/催缴按个人自用跳过 |
| M3-3 OpenMAIC 适配器 | owner 绑定、素材上传、生成、轮询、retry、内容落库与审核；`pnpm e2e:openmaic` 15 项；失败注入 17 项（500/429/malformed/连接重置/缺字段/超时、轮询恢复、retry、warning）；重启恢复 16 项（杀进程后复用原 run 继续轮询，上游只生成一次）；素材库列表 API 与 `/internal/openmaic/materials` 页面；真实 OpenMAIC 1.5.0-rc.2 + DeepSeek 完成 9/9 生成（scene 8 超时暂停后 retry 续跑），内容进入 `review`；方舟 Agent Plan 真实生成 3/3 场景成功（slide，内容 `review`，课堂文档 64KB 已转存）；真实 warning 6/6（图像媒体失败 → `succeeded_with_warning`，内容 `review`）；A/B 上游 owner 隔离 22/22（双实例）；报告 `docs/reports/m3-3-real-openmaic.json`、`m3-3-real-openmaic-ark.json`、`m3-3-warning.json`、`m3-3-owner-isolation.json`、`openmaic-failure-injection.json`、`m3-3-restart-recovery.json` |
| M5-2 livebook iframe | `interactive_events` 迁移 0007、必要交互完成校验、`postMessage` 校验与 sandbox/CSP、断网/加载失败降级与恢复；主应用 CSP `frame-src` 白名单；`pnpm e2e:livebook` 10 项；报告 `docs/reports/m5-livebook-security.json` |
| M5 内容资产盘点 | `pnpm m5:inventory`：12 册 / 162 个互动活页，其中物理 93、化学 37；`pnpm db:etl:livebook` 导入物理/化学教材结构 130 个知识点（物理 93 / 化学 37），报告 `docs/reports/m5-livebook-inventory.json`、`m5-livebook-etl-report.json` |
| M5 学科开关 | `FEATURE_SUBJECT_PHYSICS` / `FEATURE_SUBJECT_CHEMISTRY` 默认关闭；练习接口对未开放学科返回 403；4 项单测 |
| 端到端冒烟 | 注册 → 校准 → 错题 → 诊断（证据不足）→ 补测 → ready → 路径 5 节点 → 周报 |
| M1-7 AI 网关 | `packages/domain/src/ai/gateway.ts`（8s 超时、1 次重试、连续失败熔断）、`diagnosis_explain@v1`、`ai_runs`/`usage_ledger` 成本落库、诊断解释 API 与模板降级；`scripts/m1-7-smoke.mjs` 7/7（降级 + 成功 + 成本 180 micros）；方舟 Agent Plan（`/api/plan/v3`，`ark-code-latest`）真实调用 7/7，报告 `docs/reports/m1-7-ai-gateway-ark.json` |
| OpenMAIC 转存与启动校验 | 素材与课堂文档转存 S3/MinIO（失败只记审计、不阻塞）、S3 签名 URL（默认 15 分钟）、`pnpm s3:cleanup` 归档清理（默认 90 天）、`OPENMAIC_UPSTREAM_VERSION` 启动期校验；本机 S3 兼容联调通过（素材 68B、课堂文档 64KB/3 场景）；报告 `docs/reports/m1-7-s3-archive.json`、`m1-7-s3-classroom.json`、`s3-archive-cleanup.json` |
| DeepTutor C 端接入（Phase 1） | 子域 + SSO：主应用 `/api/deeptutor/sso` 签发 60s HS256 票据并审计；DeepTutor 新增 `/api/auth/sso`（补丁 `integrations/deeptutor/`）；入口「AI 学习空间」；已用 8010 后端 + 3020 Web 完成浏览器端到端登录回跳，报告 `docs/reports/deeptutor-sso-e2e.json`；方案 `docs/DEEPTUTOR-INTEGRATION.md` |

### 2.2 未完成

| 项 | 状态 |
|---|---|
| G0-2 教研复核 | 已完成：2026-11-18 刘天驰逐行签字，40/40 pass（20 知识点 + 20 题），无 reject；`pnpm review:g0-2` PASS |
| G0-4 诊断定义与 20 案例 | 已完成：`docs/DIAGNOSIS-SPEC.md`、`m1-student-cases@1.0`（20 案例，跨年级 20 个）、`docs/reports/m1-diagnosis-eval.json` |
| 12 道带图题 | 已完成：上游 `figure` 内联 SVG 导入 `questions.figure_svg`，练习页渲染配图，覆盖报告 `g7-figure-questions.json` |
| M2-1 内容版本/审核/发布 | 已完成：API、`/internal/content`、版本不可变 E2E（18 项） |
| M2-2 播放器/学习时长 | 已完成：`/learn/[lessonId]`、`learning_sessions` 事件协议、可信时长与完成门槛（22 项 E2E） |
| M2-3 家长验证/同意/周报 | 已完成：`guardian_links` + `consents` 双条件、撤回立即失效、`/api/parent/students/*`、`/guardian`、`/parent/reports`（26 项 E2E） |
| M2-4 审核后台与来源 | 已完成：`source`/`license` 字段、迁移 0005、审核队列状态筛选（24 项 E2E） |
| G0-3 OpenMAIC 契约 | 已完成：`docs/OPENMAIC-CONTRACT.md`、`packages/domain/src/openmaic.ts`、15 项契约单测；真实上游联通验收留待 M3 |
| M3 教师/机构/OpenMAIC | M3-1/2/4/5 已完成；M3-3 适配器、契约桩、真实上游生成、真实 warning 与 A/B owner 隔离均已完成 |
| M4 私有化/运营 | 私有化安装、备份恢复、权益后台、状态页、内容申诉已完成；支付与催缴按个人自用跳过（不适用） |
| M5 科学学科 | M5-2 iframe 适配、安全测试与弱网/离线降级已完成；物理/化学教材结构 ETL（130 知识点）与学科开关已完成；全学科题库 5000 题已导入并批量审核，规则先修边 423 条；M5-1 非数学课标映射已完成 AI 预检（10 科均过 80% 门禁），分学科评测与 M5-3 教研签字待外部输入 |
| DeepTutor C 端 | Phase 1 SSO 已实现；DeepTutor 安装联调、课程/题库快照、学习事件双写、生成内容回传待实施（`docs/DEEPTUTOR-INTEGRATION.md`） |

### 2.3 数据基线

- 数学知识点 870，七上 61。
- 物理/化学教材结构 130（物理 93、化学 37），来源 livebook books.json，CC BY-NC-SA 4.0。
- 先修边 1,459，七上相关 102，其中 18 条指向低年级。
- 数学题 3,621，七上 266 道可自动判分（上游 268，2 道 `self` 排除）。
- 课标 1,071 条，知识点-课标映射 1,843 条；10 科课标覆盖率 86%–100%。
- 七上带图题 12 道，已导入内联 SVG（`questions.figure_svg`）并在练习页渲染。
- 上游 commit：`402572c24d6a95df355718b5f17fe56d4b4bdc0d`。

---

## 3. 产品版本路线

| 版本 | 内容 | 对应里程碑 | 个人自用建议 |
|---|---|---|---|
| V1 诊断闭环 | 注册、校准、答题、判分、掌握度、诊断、补测、路径、周报 | M0–M1 | 必做 |
| V2 内容体验 | 微课、播放器、学习时长、家长报告、内容审核后台 | M2 | 建议做；家长端可简化为报告查看 |
| V3 教学与机构 | 学号激活、班级、作业、教师端、OpenMAIC 互动课 | M3 | 可选；可当多角色练习 |
| V4 运营与私有化 | 支付、权益、机构后台、私有化安装、备份恢复 | M4 | 支付可跳过；私有化/备份必做 |
| V5 科学学科 | 物理/化学知识点、livebook 互动内容 | M5 | 可选 |

---

## 4. 技术架构与模块边界

### 4.1 总体架构

```text
Next.js 15 App Router (apps/web)
  ├─ 学生端 / 家长端 / 教师端 / 机构后台（路由组隔离）
  ├─ Route Handlers（REST + SSE）
  └─ Auth.js v5 + 会话/工作区
        │
        ├─ packages/domain（纯业务：判分、掌握度、诊断、路径、报告、权益）
        ├─ packages/db（Drizzle schema、仓储、迁移、ETL）
        │
        ├─ PostgreSQL 16 + pgvector（主业务数据 + 向量检索）
        ├─ Redis 7 + BullMQ（M2 起：生成、报告、OCR、通知）
        ├─ S3 兼容存储（内容、音频、图片）
        ├─ AI 网关（Omni-Edu / 商业 API，OpenAI 兼容）
        └─ 外部服务：OpenMAIC（互动课）、VoiceStudio（离线音频）
```

### 4.2 模块边界

| 模块 | 职责 | 关键表 |
|---|---|---|
| 身份与租户 | 用户、登录、会话、工作区、成员 | `users`、`sessions`、`orgs`、`memberships` |
| 课程与图谱 | 学科、知识点、先修边、课标 | `subjects`、`knowledge_points`、`prerequisite_edges`、`curriculum_standards` |
| 题库 | 题目、选项、答案、知识点映射 | `questions`、`question_knowledge_points` |
| 答题与判分 | 作答、判分、幂等 | `attempts` |
| 掌握度 | 重算、快照 | `mastery`、`mastery_snapshots` |
| 诊断 | 候选、证据、补测 | `diagnoses`、`diagnosis_attempts` |
| 学习路径 | 闭包、拓扑、路径项 | `learning_paths`、`learning_path_items` |
| 内容 | 内容项、不可变版本、审核、课时块 | `content_items`、`content_versions`、`content_reviews`、`lessons`、`lesson_blocks` |
| 学习会话 | 播放进度、有效时长 | `lesson_progress`、`learning_sessions` |
| 报告 | 周报、诊断报告、班级报告 | `reports` |
| 机构教学 | 班级、作业、提交、批改 | `classes`、`class_members`、`assignments`、`submissions` |
| 权益与计费 | 套餐、订单、订阅、权益、用量 | `plans`、`orders`、`subscriptions`、`entitlements`、`usage_ledger` |
| AI 与评测 | Prompt、调用、评测集 | `prompt_versions`、`ai_runs`、`eval_datasets`、`eval_items`、`eval_runs` |
| 运维与审计 | 任务、事件、审计、幂等 | `jobs`、`event_log`、`audit_log`、`idempotency_keys` |

### 4.3 技术决策

- 模块化单体，不拆微服务。
- 主业务只用 TypeScript；Python 服务只作为外部推理/生成服务。
- 所有租户数据通过 `app_runtime` + RLS 访问；ETL/迁移使用 `app_internal`。
- 内容版本不可变；发布指针与版本分离。
- 掌握度是缓存，永远可从 `attempts` 重算。
- AI 通过适配器隔离，可替换模型供应商。

---

## 5. 数据与关键不变量

### 5.1 数据分组

| 分组 | 代表表 |
|---|---|
| 身份/租户/合规 | `users`、`orgs`、`memberships`、`consents`、`guardian_links` |
| 课程/图谱/题库 | `knowledge_points`、`prerequisite_edges`、`questions`、`curriculum_standards` |
| 答题/诊断/掌握度 | `attempts`、`diagnoses`、`diagnosis_attempts`、`mastery`、`mastery_snapshots` |
| 路径/内容/学习会话 | `learning_paths`、`content_versions`、`lessons`、`learning_sessions` |
| 机构/班级/作业 | `classes`、`class_members`、`assignments`、`submissions` |
| 计费/权益 | `plans`、`orders`、`subscriptions`、`entitlements`、`usage_ledger` |
| AI/评测/运维 | `ai_runs`、`prompt_versions`、`eval_items`、`jobs`、`audit_log` |

### 5.2 必须始终成立的约束

1. 所有租户表有 `org_id`，RLS 默认拒绝无上下文访问。
2. `content_versions` 不可修改；`content_items.published_version_id` 指向已发布版本。
3. `attempts` 按 `(org_id, user_id, client_attempt_id)` 幂等；未判分记录不进入掌握度。
4. `mastery.score` 为 `null` 表示无证据；有证据未校准为 `estimated`。
5. `diagnoses.status='ready'` 时必须有 `target_kp_id` 和 `root_kp_id`；`insufficient_evidence` 时 `root_kp_id` 必须为空。
6. 学习路径绑定 `graph_version`、`algorithm_version`，历史路径不随内容更新漂移。
7. 周报按 `(org, user, type, period)` 唯一 upsert，趋势只来自快照。
8. 所有 AI 调用写 `ai_runs`；成本写 `usage_ledger`。
9. 敏感操作写 `audit_log`，包括工作区切换、授权撤回、内容发布、成绩修改。

---

## 6. 里程碑总览

| 里程碑 | 目标 | 关键交付物 | 退出条件 | 个人自用 |
|---|---|---|---|---|
| M0 | Gate 0 收尾与工程基线 | G0-2/G0-4 证据、CI、日志 | G0-2/G0-4/G0-5 证据 + CI 绿；G0-3 独立验收，不阻塞 M1 | 必做 |
| M1 | 个人学生诊断闭环 | 注册、判分、掌握度、诊断、路径、学生 UI | 20 案例评测达标；跨租户拒绝；E2E 通过 | 必做 |
| M2 | 微课内容与学生/家长体验 | 不可变内容、播放器、学习时长、家长报告 | 版本不可变；时长可信；授权撤回生效 | 建议做 |
| M3 | 教师/机构与 OpenMAIC | 学号激活、班级作业、教师端、互动课生成 | A/B 校隔离；作业闭环；契约测试通过 | 可选 |
| M4 | 支付、运营与私有化 | 订单/支付/权益、机构后台、私有化安装 | 对账一致；离线安装/恢复/回滚通过 | 支付可选；私有化必做 |
| M5 | 科学学科与 livebook | 物理/化学图谱与题目、iframe 互动内容 | 分学科评测；iframe 安全验收 | 可选 |

---

## 7. M0 — Gate 0 收尾与工程基线

### 7.1 任务

#### A1 上游来源登记（非阻塞）

- 新建 `docs/ASSET-SOURCE-REGISTER.md`，记录六个上游仓库 URL、commit、用途。
- taxonomy 记录 commit `402572c` 与 `CC-BY-NC-4.0` 作为来源元数据，不作为限制。
- 验收：六项资产有来源、版本、用途；不阻塞任何批次。

#### A2 G0-2 教研复核（20 知识点 + 20 题）

- 新建 `packages/db/src/export/review-sample.ts`，确定性抽样导出 `docs/reports/g0-2-review.csv`。
- 题目覆盖 `fill_blank / single_choice / short_answer` 与四个难度。
- 教研逐行标注 `pass / fix / reject`；reject 题目置 `status='archived'`。
- 验收：40 行复核率 100%，两类各至少 18 条 `pass`；有签字和原因。

#### A3 G0-4 诊断定义与 20 个学生案例

- 新建 `docs/DIAGNOSIS-SPEC.md`，冻结状态、候选公式、证据规则、补测上限和文案。
- 新建 `packages/db/src/etl/student-cases.ts`，写入 `eval_datasets(kind='student_case')` 和 `eval_items`。
- 案例覆盖 `ready / insufficient_evidence / no_issue / review`，至少 5 个跨年级先修案例。
- 验收：20 条案例；规则版本 `diagnosis-rules-v1` 由教研签字。

#### A4 M0-1 CI 与测试基线

- 新建 `infra/scripts/db-test-reset.sh`：重建 `k12_test`，执行迁移与 RLS。
- 新建 `infra/scripts/ci.sh`：install → typecheck → lint → unit → migrate → RLS smoke → build。
- 引入 Vitest，配置 `vitest.config.ts` 与 `packages/domain/test/`。
- 验收：本地 `bash infra/scripts/ci.sh` 退出码 0；Gitee Go 流水线绿色。

#### A5 日志与请求上下文

- 新建 `apps/web/lib/logger.ts`、`request-context.ts`。
- 统一错误响应 `{ code, message, requestId }`。
- 日志禁止记录手机号、邮箱、姓名、答案全文。
- 验收：`/api/health` 返回 `x-request-id`；错误响应含 `requestId`。

### 7.2 M0 退出条件

- G0-2、G0-4 有签字证据；G0-5 已通过。
- G0-3 作为 M3 的前置独立验收；未通过只关闭互动课生成，不阻塞 M1。
- CI 可重复执行，测试库与开发库隔离。
- 七上范围由导入报告确定，不再写死题量。

---

## 8. M1 — 个人学生诊断闭环

### 8.1 批次 B：可注册、可答题

#### B1 M1-1 Auth、personal org 与运行时 RLS

- 新建 `apps/web/lib/auth.ts`：Auth.js v5 + 自定义 Drizzle 适配，OTP 走 `otp_challenges`。
- 注册事务：`users` → `orgs(personal)` → `memberships(owner)` → free `entitlements` → `sessions`。
- 新建 `apps/web/lib/tenant.ts`：`withTenant()` 在事务内设置 `app.org_id / app.user_id / app.user_role`，应用连接使用 `app_runtime`。
- 路由：`/api/auth/otp/send|verify`、`/api/auth/logout`、`/api/me`、`/api/workspaces`、`/api/workspaces/switch`。
- 验收：注册自动建 personal org；跨用户/跨租户拒绝；无上下文查询返回 0；非成员切换被拒绝并写审计。

#### B2 M1-3 客观题判分与 attempt 幂等

- 新建 `packages/domain/src/grading.ts`：
  - `single_choice` 比较 key，支持 `answer.accept`。
  - `fill_blank` 数值比较（整数/小数/分数/负数），非数值做归一化 + `accept`。
  - `short_answer` 不自动判分，`is_correct=null`。
  - 禁止执行上游 `verify` 表达式。
- `POST /api/attempts`：`Idempotency-Key` + `client_attempt_id`；时长限制 300 ms–30 min。
- `GET /api/practice/questions?kpId=&limit=`：不返回答案与解析；只用教研白名单题目。
- 12 道带图题暂不进入练习召回。
- 验收：6 类单测通过；同一 `client_attempt_id` 只产生 1 条记录；判分 p95 < 300 ms。

#### B3 校准入口

- `GET /api/onboarding/calibration` 返回 5 道跨章节题；提交后触发掌握度重算。
- 验收：覆盖至少 4 个章节；完成后出现 `estimated` 掌握度。

### 8.2 批次 C：可解释

#### C1 M1-4 掌握度与快照

- 新建 `packages/domain/src/mastery.ts`，实现文档 8.4 公式：
  - 最近 200 条有效记录；`recency = exp(-ageDays/30)`；`exposure = 1/sqrt(1+同题次数)`。
  - `prior=0.3`、`priorWeight=2`；多知识点权重归一化。
  - 无证据 `score=null / unknown`；有证据未校准 `estimated`。
- 判分后重算；每日 upsert `mastery_snapshots`。
- 验收：固定时钟黄金测试；0 证据不为 0.3；重复同题边际递减；快照与 mastery 一致。

#### C2 M1-8 周报

- 新建 `packages/domain/src/report.ts`：答题数、正确率、掌握度升降 Top3、薄弱 Top5、模板建议。
- `GET /api/reports/weekly` 按唯一索引 upsert；无基线显示“暂无趋势”。
- AI 失败时返回模板。
- 验收：同一周只保留 1 条；报告可由 attempts 重算。

#### C3 M1-7 AI 网关

- 新建 `packages/domain/src/ai/gateway.ts`：OpenAI 兼容适配器，8 s 超时、1 次重试、熔断降级。
- `prompt_versions` 写入 `diagnosis_explain@v1`；`ai_runs` 记录模型、token、成本、延迟。
- AI 只解释，不修改根因和排序；输入不含 PII。
- 验收：AI 失败不阻塞规则结果；成本可追溯。

### 8.3 批次 D：可诊断

#### D1 M1-5 诊断、补测与 abstention

- 新建 `packages/domain/src/diagnosis/`：
  - `candidates.ts`：BFS ≤5 层，`gap / edgeStrength / proximity / evidenceRatio / rankingScore`。
  - `evidence.ts`：6 条证据规则、证据等级、反例、状态机。
  - `probes.ts`：优先区分 Top2 候选，上限 3 题。
  - `diagnose.ts`：校验可见性 → 判分 → 写诊断与证据 → 配额预占/结算。
- 路由：`POST /api/diagnoses`、`GET /api/diagnoses/:id`、`probe-questions`、`probe-attempts`、`evaluate`。
- 验收：答对 `no_issue`；只有目标错 `insufficient_evidence`；纯 soft 只补测；稳定正确 `review`；p95 ≤3 s。

#### D2 20 案例评测

- 新建 `packages/db/src/eval/diagnosis-eval.ts`，输出 `docs/reports/m1-diagnosis-eval.json`。
- 指标：ready 覆盖率、Conditional Top-1、Top-3、abstention、no_issue、平均证据数。
- 验收：Top-1 ≥70%、Top-3 ≥85%，或列出明确阻断项和修复计划。

### 8.4 批次 E：可闭环

#### E1 M1-6 学习路径

- 新建 `packages/domain/src/path.ts`：先修闭包 + DAG 校验 + 拓扑排序 + 年级/学期同层排序。
- 掌握度 ≥0.75 且证据达标可跳过；`unknown` 生成校准项；最多 10 项；目标最后。
- 写入路径与图谱/算法版本；每项绑 5 道题快照。
- 验收：包含全部 hard 先修；无环；目标最后；无题时返回知识点而非报错。

#### E2 学生最小 UI

- 页面：`/login`、`/onboarding`、`/diagnose`、`/diagnosis/[id]`、`/practice/[kpId]`、`/path`、`/report`。
- 组件：`QuestionCard`、`AnswerInput`（KaTeX）、`DiagnosisCard`、`MasteryBar`、`ProbeFlow`。
- 验收：375 px 可用；响应不含答案；`insufficient_evidence` 有明确文案。

#### E3 E2E 与性能证据

- Playwright：注册 → 校准 → 错题 → 诊断 → 补测 → 路径 → 练习 → 周报。
- 验收：E2E 通过；记录规则 p95、AI 耗时、单次成本。

### 8.5 M1 退出条件

- 新用户自动创建 personal org；跨租户/跨用户测试通过；CI 全绿。
- 正确答案不误诊；unknown 不默认 0.3；无证据不强给根因；补测能闭环。
- 评测报告达到约定门槛或记录阻断项。
- 规则诊断 p95 ≤3 s；AI 单独计时；成本可追溯。
- 周报可由真实快照重算，AI 失败不影响主流程。

---

## 9. M2 — 微课内容与学生/家长体验

### 9.1 任务

| 编号 | 任务 | 关键交付物 | 验收证据 |
|---|---|---|---|
| M2-1 | 内容版本、审核、发布 | `content_items`、`content_versions`、`content_reviews`、发布/下架 API | 版本不可变测试；修改生成新版本；历史路径可定位旧版本 |
| M2-2 | 播放器、学习会话、时长 | `lessons`、`lesson_blocks`、`lesson_progress`、`learning_sessions` | 事件协议 E2E；后台标签页/伪造时长不虚增 |
| M2-3 | 家长验证、同意/撤回、周报 | `guardian_links`、`consents`、`/parent/reports` | 授权撤回后立即拒绝访问；家长只能看已授权学生 |
| M2-4 | 审核后台与内容来源 | `/internal/content/:id/*`、审核队列、来源字段 | 审核流 E2E；发布前必须有审核记录 |

### 9.2 关键规则

- 内容修改必须生成新版本，不能原地更新已发布版本。
- 学习时长来自可信会话与事件，不累加客户端 `duration_ms`。
- 家长访问必须同时满足 `guardian_links` 和 `consents`，撤回立即生效。
- AI 生成内容必须人工审核后才能发布。

### 9.3 M2 退出条件

- 审核后的版本不可修改；历史报告仍能定位旧版本。
- 伪造客户端时长、断连、后台标签页不会虚增时长。
- 家长周报数据与学生端一致；撤回后权限立即失效。
- 内容下架不影响已生成的历史报告引用。

### 9.4 个人自用裁剪

- 家长端可简化为“报告查看”，跳过监护人验证。
- 微课可先用文本 + 图片 + KaTeX，音频后置。
- 内容审核后台可简化为单人审核，但版本不可变规则不降级。

---

## 10. M3 — 教师/机构与 OpenMAIC

### 10.1 任务

| 编号 | 任务 | 关键交付物 | 验收证据 |
|---|---|---|---|
| M3-1 | 全量 RLS、复合外键、跨租户 | 机构/班级相关策略、触发器、审计上下文 | A/B 校所有资源隔离 E2E；`pnpm m3:isolation` 14 项通过 |
| M3-2 | 学号激活、班级作业 | `student_credentials`、`classes`、`assignments`、`submissions` | 学号+激活码 E2E；作业创建→提交→批改闭环 |
| M3-3 | OpenMAIC 适配与上传审核 | 适配器、owner 绑定、素材、轮询、重试、产物版本化 | 契约测试；失败恢复；owner 不泄漏 |
| M3-4 | 审计、支持流程、PIA | `audit_log`、支持 runbook、数据流清单 | 关键操作审计；支持流程演练 |
| M3-5 | 学校生命周期 | 升班、转班、教师离职交接 | 批量 dry-run 差异报告；演练记录 |

### 10.2 关键规则

- 学生可以使用学号 + 一次性激活码，不强制手机/邮箱。
- 激活码只存 hash，不记录明文；失败次数和锁定生效。
- 教师只能访问任教班级；跨机构攻击必须被拒绝。
- OpenMAIC 的 owner 不自动等于 `org_id`，必须显式绑定。
- 跨租户外键关系由复合外键与 RLS 双层保证；教师只能访问任教班级，学生只能看自己所在班级与本人数据。
- 作业主观题未经人工确认不更新掌握度。

### 10.3 M3 退出条件

- 教师独立完成备课 → 审核 → 布置 → 查看提交与批改。
- 无手机号学生可安全激活；A/B 校隔离测试通过。
- OpenMAIC 生成失败可重试；job/run/classroom 不混用；warning 不被当成成功。
- 机构数据导出、审计、授权撤回可运行。

### 10.4 个人自用裁剪

- 可以只保留“多工作区 + 多角色”能力，不做真实学校采购流程。
- 班级作业可用于自己给自己布置练习。
- OpenMAIC 可作为个人内容生产工具，优先做契约和失败恢复，不追求完整课程库。

---

## 11. M4 — 支付、运营与私有化

### 11.1 任务

| 编号 | 任务 | 关键交付物 | 验收证据 |
|---|---|---|---|
| M4-1 | 支付、订单、退款、对账 | `plans`、`orders`、`payment_events`、`subscriptions`、回调与每日对账 | 重复/乱序回调不重复发权益；退款 E2E |
| M4-2 | 权益、机构后台、私有化 | `entitlements`、`usage_ledger`、`/admin/*`、本地部署包 | 配额并发测试；备份恢复；升级回滚 |
| M4-3 | 催缴、状态页、内容申诉 | 催缴流程、状态页、申诉流程 | 流程演练；异常订单可追踪 |

### 11.2 关键规则

- 支付回调必须幂等；同一事件只发一次权益。
- 权益按自然日/周/月配额预占、结算、释放。
- AI 成本精确到 micros，缓存和重试可解释。
- 私有化必须提供备份、恢复、升级、回滚和离线验收。

> 个人自用裁剪：支付、订单、退款、对账与催缴不启用（`不适用`）；权益配额、机构后台、状态页与内容申诉继续保留，用于多角色和多机构演练。

### 11.3 M4 退出条件

- 支付、权益、成本可重复对账；异常回调不重复扣款或发权益。
- 免费/付费配额并发测试通过。
- 私有化安装、备份恢复、升级回滚通过；完全离线版无公网验收。

### 11.4 个人自用裁剪

- **支付模块可以完全跳过**；保留 `entitlements` 作为功能开关即可。
- 私有化/本地部署、备份恢复是个人自用的重点，必须做。
- 机构后台可简化为单用户用量面板。

---

## 12. M5 — 科学学科与 livebook

### 12.1 任务

| 编号 | 任务 | 关键交付物 | 验收证据 |
|---|---|---|---|
| M5-1 | 物理/化学知识点、题目、诊断规则 | 分学科 taxonomy、题目、先修图、评测集 | 分学科覆盖报告；独立评测基线 |
| M5-2 | livebook iframe 适配 | 独立 origin、`postMessage` adapter、sandbox/CSP、事件校验 | 恶意脚本、跨用户重放、弱网/离线测试 |
| M5-3 | 科学内容教研审核 | 分学科审核记录与发布版本 | 审核签字；内容版本可追溯 |

### 12.2 关键规则

- 每个学科独立评测，不能沿用数学准确率。
- 互动内容完成度来自验证后的服务端事件，不是客户端自报。
- iframe 默认 `sandbox="allow-scripts"`，不授予 `allow-same-origin`。
- 不支持事件的旧内容只显示“已打开”，不伪造完成度。

### 12.3 M5 退出条件

- 每个上线学科有独立覆盖报告和评测基线。
- iframe 安全测试通过；跨用户重放被拒绝。
- 教师演示和学生在家打开均通过离线/弱网测试。

---

## 13. 跨阶段工程标准

### 13.1 安全与租户

- 所有应用查询走 `app_runtime`；ETL/迁移走 `app_internal`。
- 新增租户表必须同时提交 RLS 策略、跨租户测试和 `org_id` 索引。
- 敏感操作写 `audit_log`：切换工作区、发布/下架、授权撤回、成绩修改、导出。
- 不在日志、URL、错误信息中暴露手机号、邮箱、姓名、答案。

### 13.2 测试

| 层 | 工具 | 覆盖 |
|---|---|---|
| 单元 | Vitest | 判分、掌握度、候选排序、路径、报告模板 |
| 集成 | Vitest + 测试库 | RLS、仓储、API、幂等 |
| E2E | Playwright | 注册→诊断→补测→路径→练习→周报 |
| 评测 | 自定义脚本 | kp_mapping、student_case、Top-1/Top-3、abstention |

### 13.3 评测与防泄漏

- `kp_mapping` 与 `student_case` 数据集分离。
- 评测题不得进入练习召回和 Prompt 示例。
- 按学生划分训练/验证/测试，防止同一学生泄漏。
- 只有存在校准器时才输出 `confidence`；否则只展示证据等级。

### 13.4 可观测性

- 结构化日志：`requestId / orgId / userId / route / code / durationMs`。
- AI 调用：模型、Prompt 版本、token、成本、延迟、重试、降级。
- 关键指标：诊断 p95、AI 失败率、判分错误率、跨租户拒绝次数、队列积压。
- 个人自用也保留日志和备份，避免数据丢失无法恢复。

### 13.5 CI/CD

- 每次提交：typecheck、lint、unit、migration、RLS smoke、build。
- 迁移必须能从空库执行；破坏性 API 变更需显式确认。
- 发布前跑 E2E 和评测回归；失败不发布。
- 个人自用部署至少保留一键启动、备份、恢复脚本。

### 13.6 文档

- 架构决策写 ADR；接口变更更新 OpenAPI；数据导入更新 ETL 报告。
- 每个里程碑结束更新本计划状态和证据链接。

---

## 14. 依赖关系与关键路径

```text
M0-1 工程基线 ─→ M1-1 Auth/租户 ─→ M1-3 判分 ─→ M1-4 掌握度 ─→ M1-5 诊断 ─→ M1-6 路径/UI
                        │                                  │
                        └→ M1-7 AI 网关（并行）              └→ M2-1 内容版本 → M2-2 播放器
M1-4 → M2-3 家长报告
M1-1 → M3-2 学号/班级
G0-3 → M3-3 OpenMAIC
M3-1 → M3-4 审计
M2-3 → M4-1 支付（个人自用可跳过）
M4-1 → M4-2 权益/私有化
M1-2 数据 + 12.8 协议 → M5 科学/livebook
```

关键路径是：

```text
教研可判定性 → 判分 → 先修证据 → 补测 → 路径 → 可用闭环
```

不是“先接最大的模型”或“先做最多的内容”。

---

## 15. 分工与并行

### 15.1 角色

| 角色 | 负责 |
|---|---|
| 产品/教研 | 知识点、题目、根因/证据标注、课标映射、内容审核 |
| 全栈 | Web、API、数据库、RLS、判分、诊断、路径、部署 |
| AI/数据 | Prompt、评测、模型适配、OpenMAIC/VoiceStudio |

### 15.2 1 人

按 M0 → M1 → M2 → M3（可选）→ M4 私有化 → M5（可选）顺序推进。

M1 内部顺序：

```text
A4 → A5 → B1 → B2 → C1 → D1 → C2 → E1 → E2 → E3
```

C3 放在 C1 之后；不要先做 UI，也不要用假判分调诊断。

### 15.3 2 人

| 人 | 负责 |
|---|---|
| 全栈 A | A4、B1、B2、E1、E2、E3、M2-1/M2-2、M4 私有化 |
| 全栈/AI B | A2 工程侧、A3、C1、C3、D1、D2、C2、M2-3/M2-4 |
| 共同 | 教研签字、评测复核、跨租户验收 |

### 15.4 3 人

增加前端/内容角色，可并行 M2 UI 与内容生产；但 M1-5 必须等 M1-3 判分稳定后再开始。

### 15.5 不建议并行的事项

- 不要在判分未稳定时做诊断。
- 不要在 RLS 未验收时接真实多用户数据。
- 不要在内容版本未做时批量生产微课。
- 不要同时做支付、私有化和科学学科。

---

## 16. 验收指标与证据

### 16.1 技术指标

| 维度 | 指标 | 目标 |
|---|---|---|
| 诊断质量 | Conditional Top-1 | ≥70%，同时报告覆盖率 |
| 诊断质量 | Top-3 召回 | ≥85% |
| 诊断质量 | abstention/no_issue | 全部案例有明确状态，不强行给根因 |
| 知识点映射 | Top-1 命中率 | ≥90% |
| 规则性能 | 诊断 p95 | ≤3 s（固定环境） |
| AI 性能 | 单独计时 | 不阻塞规则诊断 |
| 成本 | 单次诊断 AI 成本 | ≤0.05 元，含重试与降级 |
| 安全 | 跨租户测试 | 100% 拒绝 |
| 内容 | 已发布内容 | 100% 有审核记录和不可变版本 |

### 16.2 验收命令

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm gate0:smoke
pnpm db:etl:taxonomy:dry
bash infra/scripts/ci.sh
pnpm --filter @k12/web exec playwright test
```

### 16.3 证据文件

- `docs/reports/taxonomy-etl-report.json`（已有）
- `docs/reports/g0-2-review.csv`
- `docs/reports/g0-4-cases.json`
- `docs/reports/m1-diagnosis-eval.json`
- `docs/reports/m1-performance.json`
- `docs/reports/m2-content-audit.json`
- `docs/reports/m3-cross-tenant.json`
- `docs/reports/m4-private-install.md`
- `docs/reports/m5-livebook-security.json`
- `docs/reports/m5-livebook-etl-report.json`
- `docs/reports/openmaic-failure-injection.json`
- `docs/reports/m3-3-real-openmaic-ark.json`
- `docs/ASSET-SOURCE-REGISTER.md`（仅来源记录）

### 16.4 完成定义（DoD）

一个任务只有同时满足以下条件才算完成：

1. 代码已提交，类型检查通过。
2. 有对应测试，测试通过。
3. 有验收命令输出或报告文件。
4. 不引入跨租户泄漏、答案泄漏或未审核内容。
5. 相关文档或 ADR 已更新。

---

## 17. 决策清单

| # | 决策 | 选项 | 默认建议 | 最晚时点 |
|---|---|---|---|---|
| D1 | OTP 通道 | 短信 / 邮件 / 本地控制台 | 开发用控制台 + 邮件；个人自用可长期用邮件 | B1 完成后 |
| D2 | AI 提供方 | 本地 Omni-Edu / 商业 API | 有 GPU 用本地，否则商业 API；统一 OpenAI 适配 | C3 开始前 |
| D3 | Redis/BullMQ | 现在引入 / M2 再引入 | M1 用同步调用，M2 内容任务再引入 | M2 前 |
| D4 | short_answer 判分 | 自动 / 人工 | M1 不自动判分，不计入掌握度 | B2 |
| D5 | 12 道带图题 | 补图 / 排除 | 先排除出练习召回，补图后再启用 | B2 |
| D6 | 部署方式 | 本地 WSL / Docker / 云 | 个人自用优先本地 + 备份脚本；Docker 用于可移植 | M1 后 |
| D7 | 支付模块 | 做 / 跳过 | 个人自用先跳过；保留 entitlements 开关 | M4 前 |
| D8 | 分支策略 | 直接 master / 短分支 | 短分支 + CI 后合并 | A4 |

---

## 18. 风险与应对

| 风险 | 概率 | 影响 | 应对 |
|---|---|---|---|
| 范围过大，长期停在半成品 | 高 | 高 | 严格按 M1 → M2 → M3；支付/科学最后做；每阶段可独立使用 |
| 数据质量不足（61 KP/266 题） | 高 | 高 | 先教研复核，再按缺口补点补题；不凑数 |
| 诊断过度承诺 | 中 | 高 | abstention、证据等级、confidence=null；20 案例验收 |
| RLS 漏配导致数据混租 | 中 | 高 | 新增表必须带策略与测试；app_runtime 禁止 superuser |
| AI 超时/成本失控 | 中 | 中 | 规则优先、8 s 超时、熔断、缓存、成本账单 |
| OpenMAIC 契约不稳定 | 中 | 中 | 独立适配器、版本锁定、轮询与重试、契约测试 |
| 内容审核成为瓶颈 | 中 | 中 | 先做客观题闭环；微课分批审核；AI 内容不直接发布 |
| 个人自用缺少外部截止时间 | 高 | 中 | 用里程碑演示和可运行成果驱动；每个批次可演示 |
| 本地数据丢失 | 中 | 高 | 每日备份、恢复演练、迁移脚本版本化 |

---

## 19. 当前执行清单

### 19.1 本轮结果

M0 工程基线与 M1 主链路已完成并通过验证：

- A4/A5、B1/B2/B3、C1/C2、D1、E1、E2 已落地。
- 端到端演示：注册 → 校准 → 错题 → 诊断（证据不足）→ 补测 → ready → 路径 5 节点 → 周报。
- 验证命令：`pnpm typecheck`、`pnpm lint`、`pnpm test`（26 passed）、`pnpm build`、`pnpm gate0:smoke` 全部通过。

### 19.2 本轮完成（2026-11-18）

1. A2：`packages/db/src/export/review-sample.ts` 导出 `docs/reports/g0-2-review.csv`（20 KP + 20 题）与摘要；等待教研签字。
2. A3：`docs/DIAGNOSIS-SPEC.md` 冻结 `diagnosis-rules-v1`；`student-cases.ts` 写入 `m1-student-cases@1.0` 共 20 案例。
3. D2：`diagnosis-eval.ts` 输出 `docs/reports/m1-diagnosis-eval.json`，Top-1 / Top-3 / abstention / no_issue 均为 100%，`eval_runs`/`eval_results` 已落库。
4. 带图题：ETL 写入 `figure_svg`，12 道七上带图题全部有图；练习页渲染配图。
5. M2-1：内容版本、审核、发布、下架 API 与 `/internal/content` 内部页；`scripts/content-e2e.mjs` 20 项断言通过。
6. M4：`db-backup.sh`、`db-restore.sh`、`db-roundtrip-check.sh`、`upgrade-rollback.sh` 与 `docs/RUNBOOK-BACKUP.md`；往返校验报告 `docs/reports/backup-restore-report.json`。
7. M2-2：`/learn/[lessonId]` 播放器、学习会话事件协议、可信时长/后台暂停/完成门槛；`scripts/lesson-e2e.mjs` 22 项断言通过。
8. M2-3：`app_is_guardian_of` 增加 `parental_consent` 校验；`app_accept_guardian_invite` / `app_revoke_guardian_link` 以 SECURITY DEFINER 封闭跨成员写入；家长邀请/接受/撤回/学生列表/周报 API 与 `/guardian`、`/parent/reports` 页面；`scripts/guardian-e2e.mjs` 26 项断言通过（含撤回立即失效与 axe 0 serious）。
9. M2-4：内容 `source`/`license` 字段、迁移 0005 扩展来源枚举、`GET /api/content?status=` 审核队列筛选、内部页筛选与来源展示；`scripts/content-e2e.mjs` 24 项断言通过。
10. M4：`private-install.sh`、`offline-verify.mjs`、`private-package.sh` 与 `docs/RUNBOOK-PRIVATE-DEPLOY.md`；生产构建离线验收 11 项全部 PASS，生成 `dist/k12-private-<commit>-<date>.tar.gz`。
11. G0-3：`docs/OPENMAIC-CONTRACT.md` 冻结契约；`packages/domain/src/openmaic.ts` 提供 owner 绑定、状态映射、warning、轮询与重试纯函数；15 项单测通过。
12. G0-2：2026-11-18 由刘天驰完成 40 行逐行签字（20 知识点 + 20 题全部 pass，无 reject）；`docs/reports/G0-2-REVIEW-TODO.md` 记录完成状态，`pnpm review:g0-2` PASS。
13. M3-1：迁移 0006 增加 classes/assignments/submissions/attempts/reports 复合外键；`m3_policies.sql` 收紧 users/classes/class_members 可见性并新增 `app_write_audit`；`packages/db/test/m3-isolation.test.ts` 14 项 A/B 校隔离测试通过。
14. M3-2：机构工作区与班级 API、教师按邮箱加入、学生学号+一次性激活码（仅存 hash、7 天有效、失败 5 次锁定 15 分钟）、学号密码登录、作业创建/发布/提交/批改；`scripts/teacher-e2e.mjs` 36 项通过（含 A/B 校隔离、答案不泄露、锁定与页面冒烟）；新增 `/teacher`、`/assignments`、`/student-login`。
15. M3-4：`/admin/audit` 审计查询、激活码重发支持流程、家长授权审计触发器；`scripts/support-drill.mjs` 13 项通过；新增 `docs/RUNBOOK-SUPPORT.md`、`docs/PIA-DATA-FLOW.md`。
16. M3-5：升班/转班/教师离职交接均支持 dry-run 与 apply；`scripts/lifecycle-drill.mjs` 19 项通过；报告 `docs/reports/m3-5-lifecycle-drill.json`。
17. M4：`m4_policies.sql` 原子配额函数与 20 并发扣减测试；`/api/admin/entitlements`、`/admin`、`/api/status`、`/status`、内容申诉 API 与 `/appeals`；`scripts/m4-drill.mjs` 12 项通过；支付/催缴按个人自用跳过。
18. M3-3：OpenMAIC 适配器（owner 绑定、素材上传、生成、轮询、retry、内容落库与审核）与 `scripts/fake-openmaic.mjs` 契约桩；`pnpm e2e:openmaic` 15 项通过；真实上游 9/9、真实 warning 6/6、A/B owner 隔离 22/22。
19. M5-2：迁移 0007 `interactive_events`、必要交互完成校验、`InteractiveFrame`（sandbox/CSP/postMessage/seq/session 校验）；`pnpm e2e:livebook` 8 项通过。M5-1 全学科题库 5000 题已导入并批量审核，规则先修边 423 条；非数学课标映射已完成 AI 预检并落库 586 条（10 科均过 80% 门禁）；分学科评测与 M5-3 教研签字仍待外部输入。
20. M1-7：`packages/domain/src/ai/gateway.ts`（8s 超时、1 次重试、熔断）、`diagnosis_explain@v1` 迁移种子、`ai_runs`/`usage_ledger` 成本、`POST /api/diagnoses/:id/explain` 与页面；`scripts/m1-7-smoke.mjs` 7/7（未配置降级与 fake 上游成功、成本 180 micros）。
21. OpenMAIC 转存与启动校验：素材字节与课堂文档转存 S3/MinIO（`S3_*`，5s 超时，失败只记审计不阻塞），`OPENMAIC_UPSTREAM_VERSION` 与契约版本不一致时启动失败。

### 19.3 下一步

1. M1-7 与 OpenMAIC 转存/启动校验已完成（2026-11-18）；素材与课堂文档已用 S3 兼容服务联调通过，正式 S3 的签名 URL/生命周期待部署环境确认。
2. M5-1/M5-3：题库已导入；非数学课标映射已完成 AI 预检（586 条，10 科过 80%，剩余 19 个 KP 与 23 条跨学段映射待教研）；仍需分学科诊断案例、教研签字与内容审核。
3. 真实学校数据接入前：完成正式隐私政策、监护人告知与机构 DPA。

### 19.4 里程碑演示标准

| 里程碑 | 演示内容 |
|---|---|
| M0 | `bash infra/scripts/ci.sh` 绿；G0-2/G0-4 证据可查 |
| M1 | 新用户注册 → 校准 → 错题 → 诊断 → 补测 → 路径 → 练习 → 周报 |
| M2 | 诊断后打开微课 → 完成练习 → 家长看到周报；撤回授权立即失效 |
| M3 | 教师建班 → 布置作业 → 学生提交 → 教师批改；OpenMAIC 生成成功/失败可恢复 |
| M4 | 私有化安装 → 备份 → 恢复 → 升级回滚；支付对账（如启用） |
| M5 | 物理/化学独立诊断；livebook 互动课完成度可信 |

> M1 主链路已可演示；下一步优先补 G0-2 教研复核、G0-4 20 案例与 D2 评测，再进入 M2。

---

## 20. 验证记录（2026-11-16）

| 命令 | 结果 |
|---|---|
| `pnpm typecheck` | 通过（db / domain / web） |
| `pnpm lint` | 通过，无 ESLint 警告 |
| `pnpm test` | 5 个测试文件、26 个测试全部通过 |
| `pnpm build` | Next.js 构建成功，22 个页面/路由生成 |
| `pnpm gate0:smoke` | PASS：59 表、59 RLS、99 策略、跨租户/无上下文拒绝 |
| 端到端 API 冒烟 | 注册 → 校准 → 判分 → 诊断 `insufficient_evidence` → 补测 5 题 → `ready` → 路径 5 节点 → 周报 |

端到端冒烟关键结果：

```text
diagnosisInitial: insufficient_evidence
probeQuestionCount: 5
diagnosisAfterProbe: ready
pathItems: 5
pathFirst: cnm_p008
pathLast: cnm_001
reportAttempts: 4
reportCorrectRate: 0
```

---

## 21. 试卷批注 UI 专项

已单独拆分为 [PAPER-ANNOTATION-PLAN.md](./PAPER-ANNOTATION-PLAN.md)。

- 视觉系统已落地：应用外壳、首页、登录、校准、路径、练习、诊断、周报、SVG 图标、favicon。
- 已完成 PA-1 设计令牌、PA-2 题目组件、PA-3 状态/证据/候选组件、PA-4 数据/掌握度/空态组件、PA-5 加载/错误/空态统一、PA-6 诊断报告打印、PA-7 无障碍审计、PA-8 键盘/减少动效、PA-9 三档视觉回归、PA-10 内联样式清理。
- P0 已全部完成；P1 文字批注已决策使用独立表 `attempt_annotations`（[ADR 0001](./adr/0001-annotation-storage.md)），不使用 `attempts.client_meta`，实现时新增第 60 张表并更新 Gate 0 计数。
- P1 已完成（PB-1 ~ PB-6）：迁移与 RLS、批注服务与 API（幂等、软删除、越权 404）、练习页 `AnnotationBox`、诊断证据链 `.annotation-note`、打印样式、`scripts/annotation-e2e.mjs`（23 项断言全通过，含批注区 axe 0 serious）。
- 已修复：`attempt_annotations` 的 SELECT 策略含 `deleted_at IS NULL` 会导致软删除触发 PostgreSQL 42501（UPDATE 会把 SELECT 策略应用到新行）；策略已去掉该条件，改由查询层过滤。
- 已验证：`pnpm typecheck`、`pnpm lint`、26 个测试、`pnpm build`；Playwright 390/768/1440 截图，0 控制台错误、0 横向溢出；axe 8 个页面/状态 0 serious。

---

## 22. 验证记录（2026-11-18）

| 命令 / 脚本 | 结果 |
|---|---|
| `pnpm typecheck` | 通过（domain / db / web） |
| `pnpm lint` | 通过，0 警告 |
| `pnpm test` | 64 个测试通过（含 14 个 M3 A/B 校隔离、2 个 M4 权益并发测试） |
| `pnpm build` | 通过；共 56 个页面/路由；新增 OpenMAIC、互动事件与 livebook 相关路由 |
| `pnpm gate0:smoke` | 61 表 / 61 RLS / 105 策略，全部 PASS |
| `pnpm db:roundtrip` | 备份恢复往返 PASS，报告 `docs/reports/backup-restore-report.json` |
| `pnpm --filter @k12/db db:eval:diagnosis` | 20 案例，Top-1 / Top-3 / abstention / no_issue 均 100% |
| `node scripts/visual-check.mjs` | 390/768/1440 全部通过，0 控制台错误、0 横向溢出 |
| `node scripts/a11y-check.mjs` | 8 个页面/状态 0 违规；焦点与减少动效通过 |
| `node infra/scripts/offline-verify.mjs` | 生产构建 11 项全部 PASS（无外部服务/CDN、RLS、构建、登录闭环） |
| `pnpm review:g0-2` | 40/40 已复核；知识点 pass 20、题目 pass 20；签字 刘天驰 / 2026-11-18；PASS |
| `pnpm m3:isolation` | 14 项通过：班级/作业/提交/用户资料/审计的 A/B 校隔离与复合外键拒绝 |
| `pnpm e2e:annotation` | 23 项断言通过 |
| `pnpm e2e:content` | 24 项断言通过（来源/许可、审核队列、版本不可变） |
| `pnpm e2e:lesson` | 22 项断言通过（伪造时长、后台暂停、重放、完成门槛、跨用户） |
| `pnpm e2e:guardian` | 26 项断言通过（邀请→同意→切换工作区→周报→撤回立即失效→重新授权；含 axe） |
| `pnpm e2e:teacher` | 36 项断言通过（学号激活→班级→教师加入→作业发布→提交→批改；A/B 校隔离；答案不泄露；失败锁定；教师台/学生作业页浏览器冒烟） |
| `pnpm support:drill` | 13 项通过（锁定→重发激活码→重新激活→旧密码失效→审计可读/学生不可读） |
| `pnpm lifecycle:drill` | 19 项通过（升班/转班/教师交接 dry-run 与 apply、归档、审计） |
| `pnpm m4:drill` | 12 项通过（权益发放/配额 0 拒绝诊断/申诉受理/状态页/审计） |
| `pnpm e2e:openmaic` | 15 项通过（绑定校验、素材、生成、轮询、warning、retry、终态、A/B 校隔离） |
| `node scripts/openmaic-failure-e2e.mjs` | 17 项通过（500/429/malformed/连接重置/缺字段/超时 → 502、轮询单次失败恢复、retry 复用原 run、warning 不当作成功） |
| `node scripts/openmaic-restart-e2e.mjs` | 16 项通过（生成中杀进程→重启→恢复轮询；同一 runId；上游 generationCount=1、retryCount=0） |
| `pnpm openmaic:real` | 真实 OpenMAIC 1.5.0-rc.2 + DeepSeek：素材上传、绑定、生成 9/9；scene 8 超时暂停后 retry 成功，内容进入 `review` |
| `pnpm e2e:livebook` | 10 项通过（sandbox、必要交互、伪造事件、重复 seq、白名单、断网降级与恢复） |
| `pnpm m5:inventory` | 12 册 / 162 个互动活页；物理 93、化学 37；报告 `docs/reports/m5-livebook-inventory.json` |
| `pnpm db:etl:livebook:dry` | 5 册 / 130 个知识点（物理 93、化学 37）；报告 `docs/reports/m5-livebook-etl-report.json` |
| `pnpm s3:cleanup -- --dry-run` | 扫描 14 个归档对象，0 个超过 90 天；报告 `docs/reports/s3-archive-cleanup.json` |
| 素材库 API | 上传 → `GET /api/openmaic/materials` 返回素材与转存状态；页面 `/internal/openmaic/materials` 200 |

产物：

- `docs/reports/g0-2-review.csv`、`g0-2-review-summary.json`
- `docs/reports/g7-figure-questions.json`
- `docs/reports/m1-diagnosis-eval.json`
- `docs/reports/backup-restore-report.json`
- `docs/reports/private-offline-report.json`
- `dist/k12-private-<commit>-<date>.tar.gz`、`.sha256`、`.manifest.json`
- `.impeccable/review/content-admin.png`、`content-e2e.json`
- `.impeccable/review/lesson-player.png`、`lesson-player-completed.png`、`lesson-e2e.json`
- `.impeccable/review/guardian-page.png`、`parent-reports.png`、`guardian-e2e.json`
- `docs/DIAGNOSIS-SPEC.md`、`docs/CONTENT-ADMIN.md`、`docs/LEARNING-SESSION.md`、`docs/OPENMAIC-CONTRACT.md`、`docs/RUNBOOK-BACKUP.md`、`docs/RUNBOOK-PRIVATE-DEPLOY.md`
- `docs/RUNBOOK-SUPPORT.md`、`docs/PIA-DATA-FLOW.md`
- `docs/reports/m3-4-support-drill.json`、`m3-5-lifecycle-drill.json`、`m4-drill.json`
- `docs/reports/m5-livebook-inventory.json`、`m5-livebook-security.json`、`m5-livebook-etl-report.json`
- `docs/reports/m3-3-real-openmaic.json`、`m3-3-real-openmaic-ark.json`、`m3-3-warning.json`、`m3-3-owner-isolation.json`、`m3-3-baseline-restored.json`、`openmaic-failure-injection.json`、`m3-3-restart-recovery.json`
- `docs/reports/m1-7-ai-gateway.json`、`m1-7-ai-gateway-success.json`、`m1-7-s3-archive.json`、`m1-7-s3-classroom.json`、`m1-7-ai-gateway-ark.json`、`s3-archive-cleanup.json`
- `docs/TEST-PLAN-M3-3-REMAINING.md`

外部未闭环项：M3-3 已完成真实 OpenMAIC + DeepSeek 与方舟 Agent Plan 两条生成链路、真实 warning、A/B 上游 owner 隔离与重启恢复；M1-7 AI 网关已完成；OpenMAIC 转存与物理/化学教材结构 ETL 已完成。M5-1 题库/先修/课标与 M5-3 教研审核仍待外部资产与签字。G0-2 已于 2026-11-18 由刘天驰逐行签字，40/40 通过。
