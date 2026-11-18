# M3-3 / M5 待办清单：所需环境与资产

| 项目 | 内容 |
|---|---|
| 用途 | M3-3（OpenMAIC 适配）与 M5（科学学科 + livebook）启动前的环境、资产与任务清单 |
| 依据 | [WORK-PLAN.md](./WORK-PLAN.md) §10、§12；[OPENMAIC-CONTRACT.md](./OPENMAIC-CONTRACT.md)；[DEVELOPMENT-PLAN.md](./DEVELOPMENT-PLAN.md) §12.8 |
| 当前状态 | M3-3 适配器与契约桩已完成，真实上游待服务；M5-2 iframe 适配已完成，M5-1/M5-3 待外部数据 |
| 更新日期 | 2026-11-18 |

> 勾选规则：环境项全部就绪、资产项有明确来源/版本/责任人后，才进入实现与验收。
> 不在本清单中的假设（如上游 webhook、导出 URL、owner 等于 org_id）一律不成立。

---

## 一、M3-3 OpenMAIC 真实适配器

### 1.1 所需环境

- [ ] **OpenMAIC 服务实例**
  - 锁定版本/commit，写入 `UPSTREAM-MANIFEST.md` 与 `openmaic_owner_bindings.upstream_version`
  - 本机 `http://localhost:<port>` 或远端 `https://<domain>` 可访问
  - 提供 health/version 探测接口（若上游没有，记录替代探测方式）
- [ ] **契约联调环境**
  - 上游契约版本与 `OPENMAIC_CONTRACT_VERSION` 一致
  - 可创建素材、生成课堂、查询 run、retry 的测试配额
  - 允许构造失败（超时、429、500、malformed JSON、`retryable=true`）
- [ ] **网络与安全**
  - 主应用到上游的出网策略、DNS、代理、TLS 证书
  - 请求超时、轮询间隔、退避上限、最大重试次数可配置
  - 上游凭据只存 secret 引用，不落库明文、不进日志
- [ ] **对象存储**
  - S3/MinIO bucket、AK/SK、endpoint、region
  - 素材与生成产物的转存路径、签名 URL 有效期、生命周期清理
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
- [ ] **功能开关**
  - `FEATURE_OPENMAIC_GENERATION` 默认关闭；契约验收通过后再开

### 1.2 所需资产

- [ ] **契约样本（脱敏）**
  - 素材上传请求/响应样本（含 `materialId`）
  - 生成请求/响应样本（`jobId/runId/status/pollUrl/pollIntervalMs`）
  - 轮询 `queued/running/succeeded/failed` 各一份
  - `warning` 样本（warning 不得当作成功）
  - retry 请求/响应样本
- [ ] **测试素材**
  - PDF/PPTX/图片/音频各至少 1 份
  - 记录 MIME、文件名、大小、来源、版本/许可
  - 覆盖允许的最大文件与超限文件各 1 份
- [ ] **测试租户与 owner 绑定**
  - A/B 两个 org，各自独立的 `owner_key` 与凭据
  - `auth_mode` 明确：`host_credential` / `fixed_owner` / `cookie_isolated`
  - A 的 run/素材/classroom 不能被 B 读取的测试数据
- [ ] **失败注入脚本/场景**
  - 上游超时、连接拒绝、429、500、返回缺字段、`failed + retryable`
  - 轮询中断后进程重启恢复
- [ ] **审核与发布资产**
  - 生成产物的审核记录模板
  - 发布版本号、内容来源（`source=openmaic`）、许可字段

### 1.3 实现待办

- [ ] owner 绑定管理（API 或运维脚本）+ secret 引用校验
- [ ] OpenMAIC HTTP 客户端：上传、生成、轮询、详情、retry
- [ ] 轮询任务与幂等键；重启恢复；禁止重复提交生成
- [ ] 结果落库：只保存上游真实字段；素材/产物转存对象存储
- [ ] 状态映射与 warning 处理；失败重试上限
- [ ] 内容审核 → 发布链路复用 `content_items/content_versions`
- [ ] 契约测试（mock/录制回放）+ A/B owner 隔离测试 + 真实联调 E2E
- [ ] 功能开关与降级：上游不可用时不影响诊断/作业主链路
- [ ] 更新 `docs/OPENMAIC-CONTRACT.md` 验收记录与 RUNBOOK

### 1.4 验收标准

- 素材上传 → 生成 → 轮询 → 成功/警告 → 内容落库
- `failed + retryable` 只重试原 run，不重新生成整门课
- A/B 校 owner、run、素材、classroom 全部隔离
- 进程重启后恢复轮询且不重复生成
- warning 不被当成成功；错误可追踪到 runId/owner/版本

---

## 二、M5 科学学科与 livebook

### 2.1 所需环境

- [ ] **科学学科数据管线**
  - 物理/化学 taxonomy 来源仓库、commit、字段映射
  - ETL 导入脚本复用现有 taxonomy 管线
  - 覆盖报告与题目可判分性报告
- [ ] **数据库**
  - `subjects` 已含 `physics`/`chemistry`，确认种子数据
  - 知识点、先修边、题目、知识点映射、课标映射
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
  - 按学科开关（`FEATURE_SUBJECT_PHYSICS` / `FEATURE_SUBJECT_CHEMISTRY`）
  - 内容审核 → 发布 → 学生可见
- [ ] **测试环境**
  - 浏览器矩阵（Chrome/Edge/Safari）
  - 弱网、离线、后台标签页、断线重连
  - 恶意 iframe、伪造 origin、重放 seq、跨用户 session 测试

### 2.2 所需资产

- [ ] **物理/化学 taxonomy**
  - 知识点、章节/年级/学期、先修边
  - 每条边有方向与依据；跨年级先修单独标注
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

- [ ] M5-1：物理/化学 ETL、覆盖报告、题目可判分性、先修图
- [ ] M5-1：分学科诊断规则与评测基线（不沿用数学准确率）
- [ ] M5-2：livebook iframe 页面与 `postMessage` adapter
- [ ] M5-2：session token、origin/source/seq/session 校验
- [ ] M5-2：完成度门槛与可信学习时长
- [ ] M5-2：sandbox/CSP/资源白名单与签名 URL
- [ ] M5-3：分学科教研审核与发布
- [ ] 安全测试：iframe 逃逸、伪造 origin、重放、跨用户、恶意资源
- [ ] 弱网/离线测试与降级（只显示“已打开”）
- [ ] 更新 WORK-PLAN 证据与 `docs/reports/m5-livebook-security.json`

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
| 2 | M3-3 内容落库与审核 | M3-3 契约通过 | 待开始 |
| 3 | M5-1 科学 taxonomy/题库 | 物理/化学数据源与教研签字 | 待开始 |
| 4 | M5-2 livebook iframe | 独立 origin + 内容包 + 事件清单 | 待开始 |
| 5 | M5-3 教研审核 | M5-1 / M5-2 完成 | 待开始 |

**当前可先准备**：M5 数据字段映射与评测案例模板、livebook 事件协议实现、iframe 安全测试用例。
**必须外部提供**：OpenMAIC 服务与凭据、物理/化学题库与教研签字、livebook 内容包与授权。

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
| `S3_ENDPOINT` / `S3_BUCKET` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` | 素材与产物转存 | M3-3 |
| `LIVEBOOK_ORIGIN` | iframe 允许来源 | M5 |
| `LIVEBOOK_SIGNING_SECRET` | 内容包/媒体签名 | M5 |
| `FEATURE_OPENMAIC_GENERATION` | 互动课开关 | M3-3 |
| `FEATURE_SUBJECT_PHYSICS` / `FEATURE_SUBJECT_CHEMISTRY` | 分学科开关 | M5 |

---

## 五、执行结果（2026-11-18）

### 已完成

- [x] OpenMAIC owner 绑定、素材上传、生成、轮询、retry、内容落库与审核
- [x] 契约桩 `scripts/fake-openmaic.mjs` 与 15 项 E2E（warning、retryable、A/B 校隔离）
- [x] 迁移 0007 `interactive_events` 与 RLS
- [x] livebook `InteractiveFrame`：sandbox、白名单、postMessage/session/seq 校验
- [x] 必要交互完成门槛：服务端记录交互后才允许完成
- [x] 8 项 livebook E2E（伪造事件、重复 seq、缺失交互、非白名单地址）

### 仍需外部提供

- [ ] OpenMAIC 真实实例、owner 凭据与素材，用于替换契约桩做真实联调
- [ ] 物理/化学 taxonomy、题库、诊断案例与教研签字（M5-1 / M5-3）
- [ ] livebook 正式内容包、必要交互清单与改编授权

### 验证命令

```bash
pnpm e2e:openmaic
pnpm e2e:livebook
pnpm gate0:smoke   # 61 表 / 61 RLS / 105 策略
```
