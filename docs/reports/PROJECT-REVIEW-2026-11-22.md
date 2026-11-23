# K12 项目审查报告

- 审查日期：2026-11-22 至 2026-11-23
- 审查基线：`3691591`（`docs: 新增 K12 设置页回归总结报告`，2026-11-21）
- 范围：`apps/web`、`packages/db`、`packages/domain`、PostgreSQL RLS、DeepTutor/OpenMAIC 集成、教材 ETL、依赖与测试
- 审查方式：静态代码审查、配置检查、依赖审计及本地验证；**未使用两个真实攻击账号完成端到端渗透复现**
- 注意：审查期间工作区持续有教材和 DeepTutor 相关改动。以下行号对应审查时读取到的内容，修复前应重新定位。本文不覆盖或回滚用户改动。

## 1. 结论

**当前版本适合继续本地开发和安全整改，不建议公开部署，也不建议接入真实学生数据。**

主要原因不是构建失败，而是多条业务链路的对象级授权和内容可见性校验不完整：跨机构私有题目引用、私有/草稿答案解析读取、跨班级提交评分、批注可见性、OpenMAIC 密钥引用和 DeepTutor 服务身份边界均存在上线阻断风险。

本地验证结果良好，但测试通过不等于安全通过。目前测试更偏 happy path，缺少跨机构恶意 UUID、共享学生跨班级、混合角色、并发激活和私有内容负向用例。

### 严重度定义

- **P0**：上线阻断；可导致越权读取/修改、秘密泄露或关键信任边界失效。
- **P1**：高优先级；需要明确前提，或会造成显著业务、隐私、可靠性问题。
- **P2**：中优先级；工程健壮性、文档、运维和测试缺口。

## 2. 风险总览

| 编号 | 级别 | 问题 | 主要前提 |
|---|---|---|---|
| S-01 | P0 | 跨机构引用私有/草稿题目并泄露题干 | 已登录教职工，能创建/编辑作业并获知题目 UUID |
| S-02 | P0 | 同机构私有/草稿题答案解析可被读取；重复尝试响应混用新题 | 学生账号及题目 UUID；部分路径依赖重复 `clientAttemptId` |
| S-03 | P0 | 共享学生场景下跨班级读取/评分提交 | 教职工与学生任一有共同班级，不要求是该作业班级 |
| S-04 | P0 | 批注的角色定向和 private 可见性失效 | 能访问相关学生/机构的用户，具体取决于角色 |
| S-05 | P0 | OpenMAIC 可引用任意环境变量并携带凭据跨域轮询 | 能配置机构绑定的管理员；普通用户可创建机构成为 owner |
| S-06 | P1 | DeepTutor 同步未验证用户与机构的有效成员关系 | 受信服务或共享 HMAC 密钥持有者，不是匿名攻击 |
| S-07 | P1 | 学生激活存在并发覆盖密码竞态 | 同一有效激活凭据的并发请求 |
| B-01 | P1 | 诊断重试重复扣减额度 | 同一 `clientAttemptId` 重试 |
| B-02 | P1 | 探针题未约束到诊断推荐范围 | 能提交诊断探针请求 |
| B-03 | P1 | 学校学生无法使用页面暴露的监护人邀请流程 | 仅学校机构学生账号 |
| B-04 | P1 | 学校学生周报生成被 staff-only RLS 阻断 | 学校学生调用周报生成接口 |
| I-01 | P1 | DeepTutor “一次性”票据实际可重放 | 在有效期内再次取得同一 ticket |
| A-01 | P1 | OTP/会话生产加固不足 | 取决于生产环境变量与部署方式 |
| T-01 | P1 | 私有教材的章节和知识点映射被无条件读取 | 能访问相应教材读取路径 |
| T-02 | P1 | 教材内容重建后已验证映射和章节元数据可能过期 | 对已有验证映射的教材重新执行内容 ETL |
| T-03 | P2 | 多教材内容导入允许部分提交 | 某本教材失败且前面教材已提交 |

## 3. P0：上线前必须修复

### S-01 跨机构私有/草稿题目引用与题干泄露

**证据**

- `apps/web/lib/assignment-service.ts:81-107`：`loadQuestions()` 通过 `contentDb` 按调用方提供的 UUID 读题，没有校验题目所属机构、创建者、可见性或审核状态。
- 同文件 `141-202`：作业创建/组装使用该读题结果。
- 同文件 `362-385`、`580-653`：作业详情和后续读取链路可返回所引用题目内容。
- `contentDb` 是内容表专用的高权限只读连接，绕过 RLS 后，服务层必须补齐授权；它不是整个数据库的通用 bypass。

**影响与前提**

教职工在自己的机构创建作业时，可引用另一机构的私有或草稿题 UUID，并通过自己有权访问的作业详情取得题干等数据。UUID 是标识符，不是授权凭据。该结论来自静态调用链审查，未完成双机构账号的实时利用复现。

**修复**

1. 在应用层先通过受限连接读取题目授权所需的元数据，校验 `orgId`、调用者角色/创建者、可见性及发布/审核状态；不要先读完整内容再判断。
2. 将允许引用的规则集中为一个查询/函数，创建、更新、详情、复制和评分路径复用。
3. 数据库策略作为第二道防线；对 `contentDb` 的每次使用显式记录所需不变量。
4. 找不到与无权访问统一返回 404，避免暴露对象是否存在。

**必须增加的负向测试**

- A 机构教师引用 B 机构 private、draft、unverified 题，创建和更新均失败。
- 同机构非授权教师引用他人的 private 题失败。
- 已合法公开的题目可按产品规则引用；题目后续转为 private 后，历史作业的可见性按明确策略处理。

### S-02 私有/草稿题答案解析暴露与重复尝试响应错配

**证据**

- `apps/web/lib/practice.ts:139-164` 与 `apps/web/lib/attempt-service.ts:30-122`：`getQuestionForGrading()` 使用 `contentDb` 读取答案和解析，未做对象授权。
- `apps/web/lib/attempt-service.ts:30-122`：发现重复 `clientAttemptId` 时，没有验证已存尝试的题目/答案是否与本次请求一致，响应却使用本次重新加载的题目和评分结果。
- `apps/web/app/api/attempts/route.ts:20-35`：响应包含 `solution`。
- `infra/db/rls/m1_policies.sql:7-33`：attempt 相关策略允许同机构 private/org 题，未限定创建者、published 或 verified。

**影响与前提**

同机构学生可对私有/草稿题发起尝试并获取答案解析。重复请求还可能绕过“原尝试对象”的约束，使数据库中的旧尝试与本次返回的新题评分/解析错配。需要有效账号和题目 UUID；未进行实时攻击复现。

**修复**

1. 评分读题也必须经过与练习入口一致的可见性校验；不得把 `contentDb` 当作授权依据。
2. 在唯一约束保护下原子化创建尝试；重复 `clientAttemptId` 必须绑定用户、题目、答案摘要及操作类型。
3. 重复请求应返回首次持久化的同一响应，或在不匹配时返回 409，不能重新按新题构造响应。
4. 对答案和解析字段做服务端响应最小化，明确何时允许揭晓。

**必须增加的负向测试**

- 学生访问同机构 private/draft/unverified 题答案返回 404/403。
- 相同 `clientAttemptId` 配不同题目或答案返回 409，且不泄露新题解析。
- 并发提交相同键仅产生一条尝试，所有响应一致。

### S-03 共享学生场景下跨班级提交读取与评分

**证据**

- `apps/web/lib/assignment-service.ts:580-653`：`gradeSubmission()` 校验教职工身份和 submission ID，但没有把授权绑定到 `submission.assignment_id` 对应的班级。
- `infra/db/rls/gate0_rls.sql:259-275`、`404-440`、`545-621`：提交访问依赖 `app_is_teacher_of(student_id)`，该关系不是“教师负责该提交所属作业班级”。

**影响与前提**

教师只要与学生在任意班级存在教学关系，就可能读取或评分该学生在另一班级的作业提交，即使教师不负责目标作业班级。需要共享学生关系和目标 submission UUID。

**修复**

- 所有 SELECT/UPDATE 策略与服务查询通过 `submission -> assignment -> class_id` 校验教师是否为该班级的授权教师。
- 评分时同时校验提交、作业、班级、机构及当前状态，使用数据库约束/触发器防止跨机构外键组合。
- 管理员权限与教师权限分开表达，不复用“教过该学生”的宽泛判断。

**必须增加的负向测试**

- 教师负责 class A、学生同时属于 A/B，教师不能读取或评分 B 班作业。
- 同班教师、机构管理员按各自权限成功；无关教师和同机构其他教师失败。

### S-04 批注定向可见性错误

**证据**

- `infra/db/rls/m1_policies.sql:62-71`：批注 SELECT 使用 `visibility <> 'private' AND app_can_access_student(...)`，并叠加不受同等限制的机构管理员分支。
- `apps/web/lib/annotation-service.ts:75-95`：返回 RLS 允许的全部批注，没有再按当前角色、目标接收人和 private 规则过滤。

**影响与前提**

面向监护人或教师的定向批注可能被其他有学生访问关系的角色读取；机构管理员还可能读取 private 批注。具体暴露范围取决于当前用户角色和学生关系。

**修复**

- 将 `author`、`student`、`audience/targetRole`、目标用户、机构与 `visibility` 组合为明确策略矩阵。
- private 仅允许作者及明确指定的接收者（按产品定义）；管理员不默认拥有私密内容明文访问权。
- 服务层和 RLS 使用同一授权语义，避免一端放宽。

**必须增加的负向测试**

覆盖 student、parent、teacher、admin 两两组合：非目标角色不可读定向批注；非接收者不可读 private；作者和指定接收者可读；撤权后立即不可读。

### S-05 OpenMAIC 任意环境变量秘密外发及跨域凭据转发

**证据**

- `apps/web/lib/openmaic-client.ts:20-35`：`secretRef` 可选择任意环境变量，并将其值作为 Bearer token。
- 同文件 `138-150`：接受上游返回的绝对 `pollUrl`，继续携带凭据请求，没有强制同源。
- `apps/web/app/api/admin/openmaic/binding/route.ts:10-40`：绑定接口接受 `upstreamBaseUrl` 和 `secretRef`。
- `apps/web/app/api/workspaces/route.ts:32-92`、`apps/web/lib/openmaic-service.ts:265-338`：普通用户可创建机构并成为 owner，因此“机构管理员”不能天然代表平台级高信任配置员。

**影响与前提**

能配置机构 OpenMAIC 绑定的用户，可能让服务端把选定环境变量值发送给其控制的上游；恶意或 compromised 上游还可返回其他源的轮询 URL 并接收转发的凭据。利用需要相应配置权限及可用绑定流程，不是匿名请求。

**修复**

1. `secretRef` 改为服务端固定密钥 ID 白名单，只允许 `OPENMAIC_*` 中明确登记的项；禁止任意环境变量名。
2. 将高敏绑定配置限制为平台管理员/部署配置，不交给普通自建机构 owner。
3. `upstreamBaseUrl` 使用协议、主机、端口白名单；生产环境仅 HTTPS，阻断内网/环回/链路本地地址及 DNS 重绑定。
4. `pollUrl` 仅允许相对路径，或解析后强制与已批准 upstream 同源；重定向同样重新校验。
5. 按目标绑定决定能否带凭据；绝不向未经批准的源转发 Authorization。

**必须增加的负向测试**

`SESSION_SECRET`、数据库 URL 等秘密引用被拒绝；HTTP、环回、内网、非白名单域名、跨源 `pollUrl` 和跨源重定向均失败且不发送秘密；合法同源轮询成功。

## 4. P1：高优先级问题

### S-06 DeepTutor 服务同步缺少用户/机构成员关系验证

- `apps/web/app/api/integrations/deeptutor/events/route.ts:30-94`：HMAC 验证后信任请求中的 `orgId/userId`，未验证该用户在该机构的有效成员关系，可能为任意用户/机构写入尝试。
- `apps/web/app/api/integrations/deeptutor/mastery/route.ts` 与 `entitlements/route.ts`：读取路径同样缺少成员关系/范围校验。
- `apps/web/app/api/integrations/deeptutor/curriculum/route.ts:79-105`：注释声称 published only，但查询包含 `draft` 和 `published`，并返回 answer/solution。
- `apps/web/lib/deeptutor-sync.ts`：HMAC 覆盖 method、path/query、timestamp 和 SHA-256 body，并有 5 分钟窗口；签名构造本身不是本问题根因。

**边界**：这是受信服务或共享密钥持有者的授权范围问题，不应描述为匿名互联网攻击。

**修复**：服务请求同时校验 org、user、active membership、允许的角色/scope；按端点最小化数据字段；curriculum 仅返回已发布且允许同步的内容，草稿和答案默认排除；增加密钥分机构/分服务隔离及轮换。

### S-07 学生激活并发竞态

- `apps/web/lib/student-auth.ts:175-227`：先读凭据，再仅按 ID 更新，更新条件没有原子匹配旧 token hash 和 `invited` 状态。
- `apps/web/lib/class-service.ts:302-360`：重发激活会把状态重置为 `invited`，还需明确教师权限范围及已激活账号是否应被锁定/重置。

**风险**：两个携带同一有效激活信息的并发请求都可能通过读取检查，后提交者覆盖先设置的密码。

**修复**：单条 `UPDATE ... WHERE id=? AND token_hash=? AND status='invited'` 原子消费令牌，并检查影响行数；事务内使旧会话/旧令牌失效；重发流程使用独立权限与状态机，避免把活跃账号意外退回 invited。加入 20～50 路并发激活测试，仅一个请求成功。

### B-01 诊断重试重复扣减额度

`apps/web/app/api/diagnoses/route.ts:20-35` 在重复诊断检测之前消费 entitlement。相同 `clientAttemptId` 重试可能再次扣额度。

**修复**：在数据库事务和唯一约束内完成幂等键占用、额度扣减与诊断创建；重复键返回第一次结果。测试串行重试、并发重试及上游超时重试，额度只能扣一次。

### B-02 探针题未约束到诊断推荐范围

`apps/web/app/api/diagnoses/[id]/probe-attempts/route.ts:36-65` 接受任意 question UUID 并记录为 probe，没有校验是否属于 `recommendedProbeKpIds` 对应题集。

**修复**：校验诊断归属、题目状态及题目知识点与推荐集合的交集；不符合时拒绝，而非仅记录。增加任意题 UUID、跨机构题、非推荐知识点题负向测试。

### B-03 学校学生监护人邀请流程前后端不一致

- `apps/web/lib/guardian-service.ts:19-20`、`59-116`：只有 owner/admin 能邀请，`invitedBy` 记录学生身份。
- `apps/web/app/guardian/page.tsx:186-213`：页面向学校学生展示邀请入口。
- `scripts/guardian-e2e.mjs`：覆盖的是 OTP 创建个人机构后的 owner，不是仅学校机构学生。

**结果**：学校学生看到可用 UI，实际收到 403。

**修复**：明确产品规则。若允许学生邀请监护人，使用专门的学生自邀请能力和数据库策略，不放宽为机构管理员；若不允许则隐藏入口并给出说明。E2E 必须增加 school-only student，而不是仅用个人机构 owner 代替。

### B-04 学校学生无法生成自己的周报

`infra/db/rls/gate0_rls.sql:885-889` 的报表写入要求 staff，而 `apps/web/app/api/reports/weekly/route.ts` 暴露学生周报生成路径，二者不一致。

**修复**：若学生可生成自己的周报，为本人 `student_id = app_user_id()` 增加严格的 INSERT/UPDATE 规则，限定周报类型、机构和状态；不要为所有学生开放 staff 权限。补充学生本人成功、他人失败、跨机构失败测试。

### I-01 DeepTutor ticket 并非真正一次性

- `apps/web/lib/deeptutor.ts` 与 `integrations/deeptutor/sso.py:79-124`：JWT 含 `jti`，但没有重放存储/消费机制。
- `integrations/deeptutor/README.md:127-134`：文档暗示过期机制能让重放返回 401，与实现不符。

**修复**：在共享、原子存储中对 `jti` 做 `SET NX PX` 或等价消费，TTL 至少覆盖票据有效期；成功兑换后立即拒绝再次使用，并修正文档。测试同 ticket 串行及并发兑换，仅一次成功。

### A-01 认证与生产配置加固不足

- `apps/web/lib/auth.ts:42-132`、`185-260`：`SESSION_SECRET` 默认回退 `dev-only-change-me`；OTP 使用 `Math.random()`；限流主要按 subject，缺少 IP/设备维度。
- `AUTH_OTP_DEV_CODE=true` 会在生产也返回/记录验证码；代码中未发现实际 SMTP/SMS 发送器。
- 当前本地 `.env` 为开发配置，启用 dev OTP 且使用默认 session secret。**这不能单独证明生产环境已被攻破。**
- 个人机构创建缺少“一名用户仅一个个人机构”的唯一性和原子恢复，并发请求可能产生重复机构。
- `apps/web/lib/http.ts` 未发现统一 Origin/CSRF 校验；Cookie 写操作主要依赖 SameSite=Lax，而设计文档要求 CSRF 防护。

**修复**

1. 生产启动强制高熵 `SESSION_SECRET`，默认值只允许显式开发模式。
2. OTP 使用 `randomInt`/`randomBytes`，接入真实发送服务；按账号、IP、设备和目标联合限流，并限制验证失败次数。
3. 生产禁止 dev-code 返回和日志；启动时 fail fast。
4. 为个人机构增加数据库唯一约束和事务/冲突恢复。
5. 对所有 Cookie 认证的写请求校验 Origin/Fetch Metadata，必要时加同步 token；SameSite 仅作纵深防御。

### T-01 私有教材章节和映射无条件可见

`infra/db/rls/gate0_rls.sql:653-667` 中 `textbook_sections`、`kp_textbook_mappings` 使用 `USING (true)`，没有继承教材的 private 可见性。相关表由 `infra/db/migrations/0009_textbook_catalog.sql`、`0010_textbook_content.sql` 引入。

`content_chunks` 未授予 `app_runtime` SELECT，由 `app_content` 按 `runtime_role.sql` 读取，这部分不应误报为公开读取。

**修复**：章节和映射通过父教材的公开/机构/权限规则判断；私有教材下架后其子对象同步不可见。测试匿名、外机构学生、同机构授权用户及内容编辑角色。

### T-02 内容重建与已验证映射不一致

`packages/db/src/etl/textbook-content.ts` 在已有 verified mappings 时保留章节和映射，却删除并按新解析页面重建 chunks。结果是已验证映射和章节元数据可能继续指向旧内容或失去语义一致性。

**修复**：将源文件 hash、解析器版本、章节/chunk 稳定 ID 和映射版本纳入同一内容版本；已验证映射不应无条件跨越内容重建。重建后将受影响映射标记为需复核，或按可证明稳定的定位关系迁移。增加“修改 PDF 后重建”的回归测试，核对每个映射目标内容。

### T-03 多教材导入允许部分提交

同一 ETL 按教材分别开启事务，后续教材失败不会回滚之前已提交教材。这是**每本书原子、批次非原子**的运维行为，不应误报为单书无事务。

**修复**：在报告中明确 `committed/failed/skipped`，支持幂等重跑和按内容版本回滚；若业务要求批次全成功，再使用批次事务或 staging + 原子发布。

## 5. 需要结合调用方确认的策略风险

`infra/db/rls/gate0_rls.sql:404-440`、`545-621`、`1148-1166` 等位置中，memberships、guardian links、consents、student credentials 的部分 admin SELECT 分支缺少目标行机构绑定。

一个值得优先构造测试的条件场景是：用户在 A 机构为 admin、在 B 机构只是普通成员，同时某个服务查询没有预先按 A 机构过滤，则可能因策略未绑定目标行机构而读取 B 机构数据。

**这不是已经完成端到端利用的结论**：需要逐个核对实际调用查询和当前会话机构。建议将 admin 条件统一写成“目标行 org_id 上具备 admin”，并添加混合角色、跨机构未过滤查询测试。

另，`gate0_rls.sql:1148-1166` 附近的学生凭据/报告策略应分别按读取与写入审查，不能因某一路径符合预期就推定全表安全。

## 6. 依赖与工程问题

### 依赖审计

本次 `pnpm audit --prod` 报告 **4 个 high、2 个 moderate**。

- Drizzle 当前 `0.44.7`：按审计建议升级到 **`>=0.45.2`**，运行迁移生成、RLS 和集成测试。
- PostCSS：相关审计项建议 **`>=8.5.23`**。
- Zod 当前 `3.25.76`：相关建议为 **`>=4.6.6`**。这是大版本迁移，应评估 API、错误结构和所有 schema，不建议为消除审计直接盲升。
- `apps/web/package.json:9` 的 `next lint` 已弃用，改为直接调用 ESLint；本次直接 ESLint 验证成功。

依赖修复后以新的 lockfile 审计结果为准，不能仅凭版本号声明风险全部消失。

### 教材资产与导入现状

- 最新目录报告：2,011 个 PDF，约 131.89 GB，未计算 hash。
- 最新内容报告：56 本书、655 个 sections、4,135 个 chunks、761 个 mappings、2,944 个知识点，2,188 个未映射。
- `packages/db/src/etl/textbooks.ts` 的目录导入使用事务，并有 dry-run 和错误报告，这是良好基础。
- 未计算源文件 hash 会削弱重复导入、内容版本追踪及映射失效判断，建议优先补齐。

## 7. 测试与验证结果

| 检查 | 结果 | 说明 |
|---|---|---|
| Vitest | **通过：14 个文件，99 个测试** | 使用 threads、单 worker，避免沙箱 fork `EPERM` |
| TypeScript | **通过** | domain、db、web 均以 `--noEmit --incremental false` 检查 |
| ESLint | **通过** | 直接检查 web 的 `app components lib`，无缓存 |
| Next.js production build | **通过** | 生成 65 个静态页面 |
| 生产依赖审计 | **需整改** | 4 high、2 moderate |

本次环境曾出现 Windows 工作区 ACL 和沙箱 `EPERM`，因此采用直接 Node 命令、关闭 TS incremental、ESLint 无缓存及 Vitest threads。上述处理只影响验证方式，不改变业务源码。

**未覆盖**：

- 未用两个真实攻击账号完成跨机构/跨班级端到端渗透复现。
- 未完成真实 DeepTutor 安装及全链路联调。
- 未运行项目完整浏览器/E2E 套件；已有专项脚本不等于完整覆盖。
- 未对 131.89 GB 教材资产逐页进行内容正确性校验。

## 8. 必补安全回归矩阵

1. **跨机构恶意 UUID**：作业、练习、评分、诊断、探针、教材全部覆盖 private/draft/unverified。
2. **共享学生跨班级**：教师只负责 A 班，不能读取/评分 B 班提交。
3. **混合角色管理员**：A 机构 admin + B 机构普通成员，所有列表和详情均不能越界。
4. **批注可见性矩阵**：作者、指定接收者、非目标 parent/teacher、admin、跨机构用户。
5. **重复与并发**：attempt、diagnosis、激活、SSO ticket、个人机构创建均测串行重试和并发。
6. **秘密与外发 URL**：任意 env、跨源 pollUrl、重定向、内网地址、DNS 重绑定负向用例。
7. **服务身份边界**：DeepTutor 的非成员、撤权成员、错误机构、错误 scope、草稿课程均拒绝。
8. **school-only 学生**：监护人邀请和本人周报的真实角色 E2E。
9. **教材版本**：私有教材子表不可见；重建后映射不静默失效；批次失败可恢复。

## 9. 建议修复顺序

### 第一阶段：立即阻断高风险链路

1. 暂时限制 OpenMAIC 绑定配置，实施 secret 白名单和 pollUrl 同源。
2. 统一题目可见性查询，修复作业引用、练习评分、答案解析及重复 attempt。
3. 将提交授权绑定到作业班级，修复批注可见性矩阵。
4. 为上述路径补上负向集成测试后再考虑公开部署。

### 第二阶段：身份边界与数据完整性

5. 修复 DeepTutor 成员关系/scope、curriculum 草稿泄露和 ticket 单次消费。
6. 原子化学生激活、诊断额度及幂等处理；限制探针题范围。
7. 修复教材私有可见性和内容版本/verified mapping 一致性。

### 第三阶段：生产基线与回归

8. 强制生产密钥、关闭 dev OTP、接入真实发送器、完善限流和 CSRF。
9. 修复 school-only 学生监护人/周报流程，补齐真实角色 E2E。
10. 按兼容性升级依赖，执行完整单元、集成、RLS、浏览器和生产构建验证。

## 10. 已确认的积极设计与误报排除

- `withTenant()` 使用事务本地 `set_config(..., true)`，能避免事务间租户上下文泄漏，应继续保持。
- 现有 RLS 测试和 domain 规则是有价值的基础，但需要补充攻击型与并发用例。
- DeepTutor HMAC 签名材料覆盖和时间窗设计合理，主要缺口在签名后的对象授权。
- 监护人重新授权的恢复逻辑存在，已有相关 E2E；不再保留“重新授权后 fallback 失效”的早期怀疑。
- `addTeacher` 有 owner/admin 保护。
- 生成的 `schema.ts` 未显式列出 `using/withCheck` 不能证明部署策略为空，SQL 迁移才是实际策略依据。
- SECURITY DEFINER 函数的 public execute 默认值本身不足以证明绕过，需要结合函数体和调用链判断。
- `contentDb` 仅应视为特定内容表的 RLS bypass，不应描述为整个数据库的 bypass。

---

**发布建议：暂缓公开部署和真实学生数据接入。** 至少完成 S-01～S-05、S-06/S-07 及相应负向测试后，再进行一次独立安全复核。构建和现有测试通过只能证明当前已测路径可运行，不能抵消上述授权风险。
