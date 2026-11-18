# OpenMAIC 适配器契约（G0-3）

| 项目 | 内容 |
|---|---|
| 状态 | 契约冻结，等待 M3 适配器实现与真实上游联通验收 |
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

## 6. 验收

已具备：

- `packages/domain/test/openmaic.test.ts`：
  - warning 不当成功；
  - 未知状态/缺 classroomId 视为失败；
  - owner org/ownerKey/版本/状态不匹配全部拒绝；
  - 非本机 http 拒绝、本地 http 允许；
  - 轮询退避上限、重试次数上限。

待 M3 联通验收：

- [ ] 在契约环境完成素材上传 → 生成 → 轮询 → retry → 结果 warning。
- [ ] A/B 两个 org 使用不同 owner；A 的 run/素材/classroom 不能被 B 读取。
- [ ] 上游警告、失败、超时、断连均不产生“成功”内容版本。
- [ ] 重启进程后可从持久化 `runId/pollUrl` 恢复轮询，不重复生成。
- [ ] `OPENMAIC_UPSTREAM_VERSION` 与 `OPENMAIC_CONTRACT_VERSION` 不一致时启动失败。

运行契约单测：

```bash
pnpm test packages/domain/test/openmaic.test.ts
```
