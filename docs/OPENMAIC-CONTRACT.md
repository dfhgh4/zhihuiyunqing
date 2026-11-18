# OpenMAIC 适配器契约（G0-3）

| 项目 | 内容 |
|---|---|
| 状态 | 契约冻结；真实上游验收已完成（2026-11-18：9/9 生成、真实 warning、A/B owner 隔离） |
| 契约版本 | `2026-11-01`（`OPENMAIC_CONTRACT_VERSION`） |
| 上游版本 | 由 `openmaic_owner_bindings.upstream_version` 固定；不一致直接拒绝 |
| 依据 | `DEVELOPMENT-PLAN.md` §8.7、§10.4、§12.8 |
| 代码 | `packages/domain/src/openmaic.ts`、`packages/domain/test/openmaic.test.ts` |

> 本文件只冻结主应用与 OpenMAIC 之间的请求/响应、owner 绑定、状态映射、
> 轮询与重试语义。真实 HTTP 调用、任务队列和内容落库在 M3 实现。

---

## 1. 边界与前置

- OpenMAIC 是独立服务，不 fork 进主仓库；主应用只通过版本化适配器调用。
- 上游 owner 不等于 `org_id`。每个 org 必须在 `openmaic_owner_bindings` 中显式配置：
  - `upstream_base_url`
  - `upstream_version`（必须等于 `OPENMAIC_CONTRACT_VERSION`）
  - `owner_key`
  - `auth_mode`：`host_credential` / `fixed_owner` / `cookie_isolated`
  - `secret_ref`（只存引用，不存明文）
- 非本机地址必须使用 `https`；`http` 只允许 `localhost` / `127.0.0.1`。
- 素材上传、生成、轮询、retry 必须使用同一 owner 凭据。

校验入口：

```ts
validateOwnerBinding(binding, { orgId, contractVersion }); // 返回 issues
assertOwnerBinding(...);                                    // 失败抛 OpenmaicContractError
assertContractVersion(upstreamVersion);
```

---

## 2. 接口

```text
POST {base}/api/materials
  Content-Type: <真实 MIME>
  X-Material-Filename: <percent-encoded filename>
  body: <raw bytes>
  -> { materialId }

POST {base}/api/generate-classroom
  { "requirement": "<topic + 知识点 + 教研要求>", "materialIds": ["mat_..."] }
  -> { jobId, runId, status, pollUrl, pollIntervalMs }

GET {pollUrl}                       # 通常为 /api/generate-classroom/{runId}
  -> { status: queued|running|succeeded|failed, step, scenesGenerated, totalScenes }

GET {base}/api/generation-runs/{runId}
  -> 运行详情；不得用详情响应替代 headless poll 响应

POST {base}/api/generation-runs/{runId}/retry
  { "commandId": "<新的 UUID>" }
```

约束：

- 只保存上游真实返回的 `classroomId`、`runId`、`url`、`warning`、`upstreamVersion`。
- 不假设存在 `stageId` / `previewUrl` / `exportUrl`；导出能力单独做契约验证。
- 素材、生成产物长期保存必须转存到自有对象存储，不依赖上游临时 URL。
- 不默认上游提供 webhook；由适配器轮询到终态后产生内部幂等事件。

---

## 3. 状态映射

| 上游 | 主应用 | 说明 |
|---|---|---|
| `queued` / `running` | `pending` | 保守轮询，持久化进度 |
| `succeeded` + 无 warning | `succeeded` | 写内容版本与 `external_refs` |
| `succeeded` + warning | `succeeded_with_warning` | **不是干净成功**；warning 必须落库并进入人工审核 |
| `failed` + `retryable=true` | `failed`（可重试） | 使用上游 run retry，不重新生成整门课 |
| `failed` + `retryable=false` | `failed` | 认证/模型配置错误，不自动改请求参数 |
| 未知状态 | `failed` | 不能当成功 |
| `succeeded` 缺 `classroomId` | `failed` | 契约不完整，不能伪造产物 |

代码入口：`classifyRunSnapshot()`。

---

## 4. 轮询与重试

- 单次轮询网络失败：按指数退避继续查询原任务，**禁止重新提交生成任务**。
- 退避：`nextPollDelayMs(attempt)` → 1s、2s、4s… 上限 30s；worker 可叠加 ±20% 抖动。
- 重试条件：`retryable=true` 且 `attempts < maxAttempts`（`decideRunRetry()`）。
- 每次同步记录主应用 job 与上游 run 的状态快照，定时对账，避免双重状态机漂移。
- 任务类型固定为 `jobs.type='openmaic.generate'`，`payload` 保存
  `runId/jobId/pollUrl/ownerBindingId/upstreamVersion`。

---

## 5. 内容落库

成功（含 warning）后：

1. 写 `content_items(type='interactive_lesson')` 与新 `content_versions`。
2. 写 `external_refs(provider='openmaic')`：`classroomId`、`runId`、结果 URL、
   warning、上游版本。
3. `content_items.source='openmaic'`，`license` 记录上游版本或来源引用。
4. 必须经过人工审核指定版本后才能发布；warning 内容不得跳过审核。
5. 互动 HTML/JS 按 `DEVELOPMENT-PLAN.md` §12.8 隔离运行：
   独立 origin、`sandbox="allow-scripts"`、不注入主站 Cookie/Token。

---

## 5.1 真实服务的 owner 模式（2026-11-18 核对）

上游 OpenMAIC 不读取 `x-owner-key`；它按以下方式解析 owner：

| 上游模式 | 配置 | 对本项目的影响 |
|---|---|---|
| 单用户 | `OWNER_SINGLE_USER=true` | 所有 org 共用一个上游 owner；隔离只能在主应用侧做，适合个人自用 |
| 共享团队 | `PERSISTENCE_SHARED_OWNER_ID` + `ACCESS_CODE` | 同一部署内共用一个 owner；需要A/B隔离时必须分实例 |
| 匿名 cookie | 默认 | 每个浏览器一个 owner；适配器需按 binding 持久化 cookie 才能做到上游隔离 |

因此：

- `ownerKey` / `authMode` 仍是主应用的契约字段，但真实上游隔离需要：
  - **每机构独立 OpenMAIC 实例**（推荐，`upstream_base_url` 不同），或
  - 适配器实现 **cookie 隔离**（当前未实现）。
- 单用户模式下 A/B 校隔离由主应用 `org_id` + RLS 保证，不宣称上游 owner 隔离。
- 上游课堂文档**按 id 读取是能力式访问**（`GET /api/stages/{id}`：持有 id 即可读，不可写；见 `lib/server/agent-runtime/owner-scoped-documents.ts`）。owner fence 作用于课堂**列表**与**写入**；因此 classroom URL/ID 必须视为敏感能力凭证，由主应用按 org 授权后才下发。
- 真实联调前需配置至少一个 LLM 供应商 Key；无模型时 `/api/generate-classroom` 会直接拒绝。

---

## 6. 验收

已具备：

- `packages/domain/test/openmaic.test.ts`：
  - warning 不当成功；
  - 未知状态/缺 classroomId 视为失败；
  - owner org/ownerKey/版本/状态不匹配全部拒绝；
  - 非本机 http 拒绝、本地 http 允许；
  - 轮询退避上限、重试次数上限。

真实服务联通（2026-11-18，OpenMAIC 1.5.0-rc.2）：

- [x] 真实 health、owner 绑定、素材上传（`pnpm openmaic:real`，报告 `docs/reports/m3-3-real-openmaic.json`）
- [x] 未配置模型时返回 `MISSING_MODEL`，不会被当作成功
- [x] 配置 DeepSeek Key 后完成：素材上传 → 生成 9/9 → 轮询 →（scene 8 超时暂停）→ retry 续跑 → 内容 `review`
- [x] A/B 两个 org 使用不同 owner；A 的素材、run/job、课堂列表与写入不能被 B 读取/修改（双实例，报告 `docs/reports/m3-3-owner-isolation.json`，22/22）
- [x] 上游 warning 真实样本：图像媒体失败，`state=succeeded_with_warning`，内容 `review`（报告 `docs/reports/m3-3-warning.json`，6/6）
- [x] 重启 OpenMAIC 后复用原 `runId` retry，从暂停步骤继续，未重新生成
- [x] `OPENMAIC_UPSTREAM_VERSION` 与 `OPENMAIC_CONTRACT_VERSION` 不一致时启动失败（`apps/web/instrumentation.ts`，2026-11-18 验证）

运行契约单测：

```bash
pnpm test packages/domain/test/openmaic.test.ts
```
