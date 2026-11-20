# M3-3 / M5 待办清单：所需环境与资产

| 项目 | 内容 |
|---|---|
| 用途 | M3-3（OpenMAIC 适配）与 M5（科学学科 + livebook）启动前的环境、资产与任务清单 |
| 依据 | [WORK-PLAN.md](./WORK-PLAN.md) §10、§12；[OPENMAIC-CONTRACT.md](./OPENMAIC-CONTRACT.md)；[DEVELOPMENT-PLAN.md](./DEVELOPMENT-PLAN.md) §12.8 |
| 当前状态 | M3-3 已完成真实 OpenMAIC + DeepSeek 生成闭环、真实 warning 与 A/B 上游 owner 隔离（双实例）；M5-2 iframe 适配已完成，M5-1/M5-3 待外部数据 |
| 更新日期 | 2026-11-18 |

> 勾选规则：环境项全部就绪、资产项有明确来源/版本/责任人后，才进入实现与验收。
> 不在本清单中的假设（如上游 webhook、导出 URL、owner 等于 org_id）一律不成立。

---

## 一、M3-3 OpenMAIC 真实适配器

### 1.0 本地启动方式（2026-11-18）

仓库已在本机 `E:\kecheng\OpenMAIC`。Docker 不可用时直接用 Node + 本机 PostgreSQL：

```bash
# 1) 建库（WSL PostgreSQL 55432）
#    role=openmaic / db=openmaic
# 2) 配置 E:\kecheng\OpenMAIC\.env.local
DATABASE_URL=postgres://openmaic:openmaic_dev_password@127.0.0.1:55432/openmaic
OWNER_SINGLE_USER=true
OWNER_SINGLE_USER_ID=local
DEEPSEEK_API_KEY=sk-...
# openmaic.yml
# providers.deepseek.preset=deepseek；models: [deepseek-v4-pro, deepseek-flash]
# slots.llm=deepseek:deepseek-flash（v4-pro 在 scene actions 上更易触发 60s 超时）
# 3) 安装与启动（避开主应用 3000 端口）
cd E:\kecheng\OpenMAIC
pnpm install --frozen-lockfile
pnpm dev -- -p 3010
# 4) 健康检查
curl http://127.0.0.1:3010/api/health
```

限制：

- 未配置 LLM 供应商 Key 时，`/api/generate-classroom` 会拒绝生成；素材上传可用。
- 单用户模式下上游只有一个 owner；A/B 上游隔离需每机构独立实例或 cookie 隔离。
- `.env.local` 不提交，密钥只放本机。
- 火山方舟 Agent Plan 使用专属端点 `https://ark.cn-beijing.volces.com/api/plan/v3` 与专属 Key（普通方舟 Key 无效）；模型 `ark-code-latest`。
- Agent Plan 推理耗时较高，OpenMAIC 可通过 `OPENMAIC_SCENE_CONTENT_TIMEOUT_MS` / `OPENMAIC_SCENE_ACTIONS_TIMEOUT_MS` 放宽单步预算（本机 600s / 300s），默认值仍为 300s / 60s。

### 1.1 所需环境

- [x] **OpenMAIC 服务实例（本地 1.5.0-rc.2）**
  - 锁定版本/commit，写入 `UPSTREAM-MANIFEST.md` 与 `openmaic_owner_bindings.upstream_version`
  - 本机 `http://localhost:<port>` 或远端 `https://<domain>` 可访问
  - 提供 health/version 探测接口（若上游没有，记录替代探测方式）
- [x] **契约联调环境**
  - 上游契约版本与 `OPENMAIC_CONTRACT_VERSION` 一致
  - 可创建素材、生成课堂、查询 run、retry 的测试配额（契约桩 `scripts/fake-openmaic.mjs`）
  - 允许构造失败（超时、429、500、malformed JSON、连接重置、缺字段、`retryable=true`）
- [x] **模型凭据（DeepSeek 已配置）**
  - `DEEPSEEK_API_KEY` 已写入本机 `.env.local`（不提交）
  - `openmaic.yml`：`deepseek:deepseek-flash`，可用模型 `deepseek-v4-pro` / `deepseek-flash`
  - 图像/TTS/视频未配置，按上游降级；不影响文本互动课生成
- [x] **owner 身份模式**
  - OpenMAIC 默认按 cookie 匿名 owner；单机可用 `OWNER_SINGLE_USER=true`
  - A/B 上游 owner 隔离已验证：双实例 + 不同 `OWNER_SINGLE_USER_ID`（`docs/reports/m3-3-owner-isolation.json`，22/22）
  - 课堂按 id 读取属上游能力式设计；共享部署仍需 `ACCESS_CODE` 并确保 owner id 不跨机构复用
- [ ] **网络与安全**
  - 主应用到上游的出网策略、DNS、代理、TLS 证书
  - 请求超时、轮询间隔、退避上限、最大重试次数可配置
  - 上游凭据只存 secret 引用，不落库明文、不进日志
- [x] **对象存储（本机联调可用 s3rver 替代 MinIO）**
  - S3/MinIO bucket、AK/SK、endpoint、region 已接入（`S3_*`，5s 超时）
  - 素材（68B）与课堂文档（161KB/9 场景）转存成功路径已验证；签名 URL 与生命周期清理仍待正式 S3
  - MinIO 官方社区二进制下载已返回 410，本机可用 `npx s3rver`（默认账号 `S3RVER/S3RVER`，数据目录为临时目录）做 S3 兼容联调
- [ ] **任务与轮询**
  - 可选 Redis/BullMQ；无 Redis 时用 `jobs` 表 + 定时轮询
  - 进程重启后可从 `runId/pollUrl` 恢复，不重复生成
- [ ] **主应用环境变量**
  - `OPENMAIC_BASE_URL`
  - `OPENMAIC_CONTRACT_VERSION`
  - `OPENMAIC_TIMEOUT_MS`
  - `OPENMAIC_POLL_INTERVAL_MS`
  - `OPENMAIC_MAX_ATTEMPTS`
  - `OPENMAIC_SECRET_REF`（指向密钥管理，不直接放明文）
  - `S3_ENDPOINT` / `S3_BUCKET` / `S3_ACCESS_KEY` / `S3_SECRET_KEY`
- [ ] **数据库**
  - 现成表：`openmaic_owner_bindings`、`external_refs`、`content_items`、`content_versions`、`jobs`、`audit_log`
  - 预计无需新表；若需保存生成步骤/警告明细，新增迁移并同步 RLS、跨租户测试、`org_id` 索引
- [x] **功能开关**
  - `FEATURE_OPENMAIC_GENERATION` 默认关闭；生成与 retry 接口未开启时返回 503（FEATURE_DISABLED）
  - 本地 `.env` 已显式设为 `true`；新部署默认 `false`

### 1.2 所需资产

- [ ] **契约样本（脱敏）**
  - 素材上传请求/响应样本（含 `materialId`）
  - 生成请求/响应样本（`jobId/runId/status/pollUrl/pollIntervalMs`）
  - 轮询 `queued/running/succeeded/failed` 各一份
  - `warning` 样本（warning 不得当作成功）
  - retry 请求/响应样本
- [x] **最小测试素材（PNG 1 份已用于真实上传）**
  - [ ] PDF/PPTX/图片/音频各至少 1 份
  - 记录 MIME、文件名、大小、来源、版本/许可
  - 覆盖允许的最大文件与超限文件各 1 份
- [ ] **测试租户与 owner 绑定**
  - A/B 两个 org，各自独立的 `owner_key` 与凭据
  - `auth_mode` 明确：`host_credential` / `fixed_owner` / `cookie_isolated`
  - A 的 run/素材/classroom 不能被 B 读取的测试数据
- [x] **失败注入脚本/场景**
  - `scripts/fake-openmaic.mjs` 支持 `inject-500/429/malformed/timeout/drop/missing`、`poll-500/poll-malformed`、`retry`、`warning`
  - `node scripts/openmaic-failure-e2e.mjs` 17/17 通过；报告 `docs/reports/openmaic-failure-injection.json`
- [ ] **审核与发布资产**
  - 生成产物的审核记录模板
  - 发布版本号、内容来源（`source=openmaic`）、许可字段

### 1.3 实现待办

- [x] owner 绑定管理（API 或运维脚本）+ secret 引用校验
- [x] OpenMAIC HTTP 客户端：上传、生成、轮询、详情、retry
- [x] 轮询任务与幂等键；重启恢复；禁止重复提交生成（`node scripts/openmaic-restart-e2e.mjs` 16/16；报告 `docs/reports/m3-3-restart-recovery.json`）
- [x] 结果落库：只保存上游真实字段；素材/课堂文档已支持 S3/MinIO 转存（失败只记审计、不阻塞；成功路径已用真实生成验证）
- [x] 素材库：上传记录落审计，`GET /api/openmaic/materials` 列表 + `/internal/openmaic/materials` 页面
- [x] S3 签名 URL（默认 15 分钟，60–3600s）与归档清理脚本 `pnpm s3:cleanup`（默认保留 90 天）
- [x] 状态映射与 warning 处理；失败重试上限
- [x] 内容审核 → 发布链路复用 `content_items/content_versions`
- [x] 契约测试（契约桩）+ A/B owner 隔离测试
- [x] 真实上游联调 E2E（9/9 生成、real warning、A/B owner 隔离）
- [x] 功能开关与降级：上游不可用时不影响诊断/作业主链路
- [x] 更新 `docs/OPENMAIC-CONTRACT.md` 验收记录与 RUNBOOK

### 1.4 验收标准

- 素材上传 → 生成 → 轮询 → 成功/警告 → 内容落库
- `failed + retryable` 只重试原 run，不重新生成整门课
- A/B 校 owner、run、素材、classroom 全部隔离
- [x] 进程重启后恢复轮询且不重复生成（16/16：重启前后同一 runId、上游 generationCount=1、retryCount=0、内容仅生成一份）
- warning 不被当成成功；错误可追踪到 runId/owner/版本

---

## 二、M5 科学学科与 livebook

### 2.1 所需环境

- [x] **科学学科数据管线**
  - [x] 物理/化学互动内容盘点（livebook 12 册 / 162 活页，物理 93 / 化学 37）
  - [x] 教材结构 taxonomy：`pnpm db:etl:livebook` 从 `livebook/src/content/books.json` 导入 130 个知识点（物理 93 / 化学 37，按书→章→活页映射）
  - [ ] 题库、先修边、课标映射：需外部题库与教研签字；ETL 报告显式标注缺失
  - [ ] 覆盖报告与题目可判分性报告（当前覆盖率 100%，可判分题 0）
- [x] **数据库**
  - `subjects` 已含 `physics`/`chemistry`，种子数据确认
  - 知识点复用 `knowledge_points`；本次未新增表，无迁移
  - 题目、知识点映射、课标映射等待题库与课标数据
  - 预计无需新表；若 livebook 需要额外字段，走迁移 + RLS + 跨租户测试
- [ ] **livebook 独立 origin**
  - 独立域名/端口与 TLS
  - 与主站不同 origin，主站 Cookie 不发送到该域
  - `iframe sandbox="allow-scripts"`，不授予 `allow-same-origin`、顶层导航、弹窗、表单
- [ ] **CSP 与资源白名单**
  - 按内容 manifest 生成最小 CSP
  - 禁止任意外联、远程脚本、访问主站 localStorage
  - 媒体使用短期签名 URL
- [ ] **事件桥与学习会话**
  - `postMessage` 版本化事件：`lesson.started/progress/heartbeat/completed`
  - 服务端一次性 `clientToken`，只存 hash
  - 校验 `origin/source/session/lesson/version/递增 seq`
  - 复用 `learning_sessions`、`lesson_progress` 汇总可信时长
- [ ] **功能开关与教研流程**
  - [x] 分学科开关 `FEATURE_SUBJECT_PHYSICS` / `FEATURE_SUBJECT_CHEMISTRY`（默认关闭；练习接口对未开放学科返回 403）
  - [ ] 内容审核 → 发布 → 学生可见（待科学内容）
- [ ] **测试环境**
  - 浏览器矩阵（Chrome/Edge/Safari）：本机 Edge 已覆盖，Chrome/Safari 待补
  - [x] 弱网、离线降级与恢复（断网显示“已打开”、停止加载 iframe；恢复网络可重试）
  - [x] 恶意 iframe、伪造 origin、重放 seq、跨用户 session 测试（fixture）

### 2.2 所需资产

- [ ] **物理/化学 taxonomy**
  - [x] 教材结构已导入：130 个知识点、按书/章/活页分层，来源 livebook `books.json`（CC BY-NC-SA 4.0）
  - [ ] 知识点先修边：需教研提供方向与依据
  - [ ] 跨年级先修单独标注
- [ ] **题库**
  - 题型、答案、解析、难度、知识点映射
  - 可自动判分题占比报告；带图题图片/内联 SVG
  - 来源、版本、许可登记
- [ ] **课标映射**
  - 知识点 ↔ 课标条目
- [ ] **分学科诊断评测集**
  - 每科至少 20 个学生案例
  - 覆盖 `ready / insufficient_evidence / no_issue / review`
  - 至少 5 个跨年级先修案例
  - 教研逐条签字，规则版本独立于数学
- [ ] **livebook 内容包**
  - 离线 HTML/JS、资源 manifest、版本号
  - 必要交互清单（`requiredInteractionIds`）
  - 来源与改编授权记录；不支持事件的旧内容只能标记“已打开”
- [ ] **审核资产**
  - 分学科审核记录、发布版本、下架流程
  - 审核人签字与日期

### 2.3 实现待办

- [x] M5-1：物理/化学教材结构 ETL（130 知识点）与覆盖统计；报告 `docs/reports/m5-livebook-etl-report.json`
- [ ] M5-1：题库、先修图、课标映射、题目可判分性报告（待外部资产）
- [ ] M5-1：分学科诊断规则与评测基线（不沿用数学准确率）
- [x] M5-2：livebook iframe 页面与 `postMessage` adapter
- [x] M5-2：session token、origin/source/seq/session 校验
- [x] M5-2：完成度门槛与可信学习时长（服务端 `interactive_events`）
- [x] M5-2：sandbox/iframe 白名单与主应用 CSP（`frame-src` 白名单）；媒体短期签名 URL 待 livebook 生产环境
- [ ] M5-3：分学科教研审核与发布（待科学内容）
- [x] 安全测试：伪造事件、重复 seq、缺失交互、非白名单地址
- [x] 弱网/离线测试与降级（只显示“已打开”）；恢复网络后可重试加载
- [x] 生成 `docs/reports/m5-livebook-security.json`（基于 fake-livebook 夹具；正式内容包到位后需复跑）

### 2.4 验收标准

- 每个上线学科有独立覆盖报告与评测基线
- 跨租户、跨用户、重放事件被拒绝
- iframe 无法访问主站 Cookie/localStorage，无法顶层导航
- 完成度只来自验证后的服务端事件
- 教师演示与学生在家弱网/离线场景通过

---

## 三、依赖顺序与当前阻塞

| 顺序 | 事项 | 依赖 | 当前状态 |
|---|---|---|---|
| 1 | M3-3 契约联调 | 可用 OpenMAIC 实例 + owner 凭据 + 测试素材 | 阻塞（外部服务未提供） |
| 2 | M3-3 内容落库与审核 | M3-3 契约通过 | 已完成（契约桩验证） |
| 3 | M5-1 科学 taxonomy/题库 | 物理/化学数据源与教研签字 | 阻塞（外部数据未提供） |
| 4 | M5-2 livebook iframe | 独立 origin + 内容包 + 事件清单 | 已完成（本地夹具验证） |
| 5 | M5-3 教研审核 | M5-1 / M5-2 完成 | 阻塞（待科学内容） |

**代码侧已就绪**：OpenMAIC 适配器、livebook 事件桥、必要交互门槛、安全测试夹具。
**已盘点**：livebook 12 册 / 162 个互动活页（物理 93、化学 37、地理 32），见 `docs/reports/m5-livebook-inventory.json`；可作为 M5-1 内容候选，但尚未映射为知识点/先修边/题库。
**必须外部提供**：OpenMAIC 模型 Key、S3/MinIO、物理/化学题库与教研签字、livebook 正式内容包与授权。

---

## 四、环境变量汇总

| 变量 | 用于 | 必填 |
|---|---|---|
| `OPENMAIC_BASE_URL` | 上游地址 | M3-3 |
| `OPENMAIC_CONTRACT_VERSION` | 契约版本校验 | M3-3 |
| `OPENMAIC_TIMEOUT_MS` | 请求超时 | M3-3 |
| `OPENMAIC_POLL_INTERVAL_MS` | 轮询间隔 | M3-3 |
| `OPENMAIC_MAX_ATTEMPTS` | 重试上限 | M3-3 |
| `OPENMAIC_SECRET_REF` | 上游凭据引用 | M3-3 |
| `OPENAI_API_KEY` / `DEEPSEEK_API_KEY` 等 | OpenMAIC 生成模型的供应商 Key | M3-3 |
| `ARK_API_KEY` | 火山方舟 Agent Plan 专属 Key（OpenAI 兼容 `/api/plan/v3`） | M3-3 |
| `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL_FAST` | 主应用 AI 网关（可指向方舟 Agent Plan） | M1-7 |
| `AI_TIMEOUT_MS` / `AI_MAX_RETRIES` | AI 网关超时与重试（默认 8000ms / 1 次） | M1-7 |
| `OWNER_SINGLE_USER` / `PERSISTENCE_SHARED_OWNER_ID` | OpenMAIC owner 模式 | M3-3 |
| `ACCESS_CODE` | 共享部署站点访问码 | M3-3 |
| `S3_ENDPOINT` / `S3_BUCKET` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` | 素材与产物转存 | M3-3 |
| `NEXT_PUBLIC_OPENMAIC_ORIGIN` | OpenMAIC 互动课 iframe 允许来源 | M3-3 |
| `NEXT_PUBLIC_LIVEBOOK_ORIGIN` | livebook iframe 允许来源 | M5 |
| `LIVEBOOK_SIGNING_SECRET` | 内容包/媒体签名 | M5 |
| `FEATURE_OPENMAIC_GENERATION` | 互动课开关 | M3-3 |
| `FEATURE_SUBJECT_PHYSICS` / `FEATURE_SUBJECT_CHEMISTRY` | 分学科开关 | M5 |

---

## 五、执行结果（2026-11-18）

### 已完成

- [x] OpenMAIC owner 绑定、素材上传、生成、轮询、retry、内容落库与审核
- [x] 契约桩 `scripts/fake-openmaic.mjs` 与 15 项 E2E（warning、retryable、A/B 校隔离）
- [x] 失败注入 17 项 E2E：500/429/malformed/连接重置/缺字段/超时 → 502，轮询单次失败恢复，retry 复用原 run，warning 不当作成功（`docs/reports/openmaic-failure-injection.json`）
- [x] 重启恢复 16 项 E2E：生成中杀进程→重启→继续轮询成功，复用原 runId，上游只生成一次、无 retry（`docs/reports/m3-3-restart-recovery.json`）
- [x] 迁移 0007 `interactive_events` 与 RLS
- [x] livebook `InteractiveFrame`：sandbox、白名单、postMessage/session/seq 校验
- [x] 必要交互完成门槛：服务端记录交互后才允许完成
- [x] 10 项 livebook E2E（伪造事件、重复 seq、缺失交互、非白名单地址、离线降级与恢复）；报告 `docs/reports/m5-livebook-security.json`
- [x] 主应用 CSP：`frame-src` 按 `NEXT_PUBLIC_LIVEBOOK_ORIGIN` / `NEXT_PUBLIC_OPENMAIC_ORIGIN` 白名单，附加 `object-src 'none'`、`frame-ancestors 'none'`
- [x] 素材库列表 API 与页面；上传 → 列表 → 转存状态端到端验证通过
- [x] 物理/化学教材结构 ETL：5 册 / 130 个知识点（物理 93、化学 37），幂等导入；报告 `docs/reports/m5-livebook-etl-report.json`
- [x] 学科功能开关：`FEATURE_SUBJECT_PHYSICS` / `FEATURE_SUBJECT_CHEMISTRY` 默认关闭，练习接口对未开放学科返回 403；4 项单测

### 已联通（2026-11-18）

- [x] 本地 OpenMAIC 1.5.0-rc.2 启动（端口 3010，单用户 owner）
- [x] 真实 health、owner 绑定、PNG 素材上传通过
- [x] DeepSeek 模型配置（`deepseek:deepseek-flash`），真实生成 9/9
- [x] `scene:8:actions` 上游 60s 超时暂停后，复用原 run retry 成功
- [x] 生成内容落库为 `interactive_lesson`，`source=openmaic`，进入 `review`
- [x] 方舟 Agent Plan 真实生成：3/3 场景成功，内容 `review`，课堂文档 64,831B 与素材 68B 转存 `stored`；报告 `docs/reports/m3-3-real-openmaic-ark.json`
- 报告：`docs/reports/m3-3-real-openmaic.json`

### 仍需外部提供

- [x] 真实 warning 样本（图像媒体失败，警告落库；报告 `docs/reports/m3-3-warning.json`）
- [x] A/B 上游 owner 隔离（双实例不同 `OWNER_SINGLE_USER_ID`；报告 `docs/reports/m3-3-owner-isolation.json`）
- [ ] 物理/化学 taxonomy、题库、诊断案例与教研签字（M5-1 / M5-3）
- [ ] livebook 正式内容包、必要交互清单与改编授权

### 验证命令

```bash
pnpm e2e:openmaic
node scripts/openmaic-failure-e2e.mjs
node scripts/openmaic-restart-e2e.mjs
pnpm e2e:livebook
pnpm db:etl:livebook:dry
pnpm s3:cleanup -- --dry-run
pnpm gate0:smoke   # 61 表 / 61 RLS / 105 策略
```
