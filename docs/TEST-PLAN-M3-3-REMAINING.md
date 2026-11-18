# M3-3 剩余两项验收测试计划

| 项目 | 内容 |
|---|---|
| 范围 | ① 真实 warning 样本；② A/B 上游 owner 隔离 |
| 当前基线 | OpenMAIC 1.5.0-rc.2、DeepSeek `deepseek-flash`、单用户 owner、主应用 3000 |
| 已完成 | 真实生成 9/9、超时暂停后 retry 续跑、内容落库为 `interactive_lesson`（`review`） |
| 报告路径 | `docs/reports/m3-3-warning.json`、`docs/reports/m3-3-owner-isolation.json` |
| 更新日期 | 2026-11-18 |

> 两项均为非阻塞验收：不通过不影响诊断、班级作业与已完成的 OpenMAIC 主链路，但必须在启用多机构真实使用前通过。

---

## 1. 测试环境与前置条件

| 项 | 要求 |
|---|---|
| OpenMAIC | 1.5.0-rc.2，`http://127.0.0.1:3010` |
| 模型 | DeepSeek Key 已配置；`slots.llm=deepseek:deepseek-flash` |
| 数据库 | WSL PostgreSQL 55432，`openmaic` 库 |
| 主应用 | `http://localhost:3000`，已配置 OpenMAIC 绑定 |
| 测试账号 | 每个测试新建独立机构与用户，避免污染既有数据 |
| 生成耗时 | 单场景约 30–90 秒；建议要求“只生成 3 个场景”以控制时长 |
| 超时策略 | 上游单步 60 秒超时；失败后使用 `retry` 复用原 run |

建议的短需求：

```text
只生成 3 个场景的七年级勾股定理互动课，包含一个情境引入和一个例题。
```

---

## 2. 验收项一：真实 warning 样本

### 2.1 目标

证明真实上游在“部分媒体生成失败但课程主体成功”时返回 warning，并且主应用：

- 不把 warning 当成普通成功；
- 把 warning 写入任务结果、内容描述和 `external_refs`；
- 内容仍进入人工审核，不自动发布。

### 2.2 诱导方式

首轮曾尝试**无效 TTS Key** 触发旁白缺失，实测上游把 narration 步骤失败视为整单失败（run `paused`），不会产生 warning，因此改用真实 warning 语义：**课程主体成功、部分媒体项失败**。

使用无效的图像 Key 让 `mediaGenerations` 的图片项失败（不是伪造上游响应）：

1. 在 `E:\kecheng\OpenMAIC\.env.local` 增加：

```env
OPENAI_IMAGE_FAKE_KEY=sk-invalid-warning-test
```

2. 在 `openmaic.yml` 增加图像 provider 与槽位：

```yaml
providers:
  deepseek:
    preset: deepseek
    apiKey: ${DEEPSEEK_API_KEY}
    models: [deepseek-v4-pro, deepseek-flash]
  openai-image:
    preset: openai-image
    apiKey: ${OPENAI_IMAGE_FAKE_KEY}
    models: [gpt-image-1]

slots:
  llm: deepseek:deepseek-flash
  image: openai-image:gpt-image-1
```

3. 重启 OpenMAIC，确认 `/api/health` 的 `capabilities.imageGeneration=true`。
4. 新建测试机构并绑定 3010。
5. 用短需求创建生成任务，并**显式要求每个场景配一张 AI 示意图**，确保 outline 产生 `mediaGenerations`：

```text
只生成 3 个场景的七年级勾股定理互动课，包含一个情境引入和一个例题；每个场景都必须包含一张 AI 生成的示意图。
```

6. 轮询到终态。图片请求失败后媒体 checkpoint 记为 `failed`，场景照常完成。

### 2.3 预期结果

| 检查 | 预期 |
|---|---|
| 上游 job `status` | `succeeded` |
| 上游 `result.warning` | 非空，包含 `could not be generated` 与失败计数 |
| 主应用 `generation.state` | `succeeded_with_warning` |
| 主应用 `generation.warning` | 与上游 warning 一致 |
| 内容 `description` | 包含 `带警告` 与 warning 文本 |
| 内容 `status` | `review` |
| 内容 `source` | `openmaic` |
| `external_refs.metadata.warning` | 非空 |
| 审计 | 存在 `openmaic.generation_succeeded_with_warning` |

### 2.4 失败判定

- 上游返回 `succeeded` 但主应用 `state` 为普通 `succeeded`；
- warning 丢失或内容 description 不含警告；
- 内容被自动发布（`publishedVersionId` 非空）；
- 把媒体失败误判为整单失败，或把失败内容当作无警告成功。

### 2.5 自动化

直接复用 `scripts/openmaic-real-smoke.mjs` 的 warning 模式，不另建脚本：

```powershell
$env:OPENMAIC_EXPECT_WARNING='true'
$env:OPENMAIC_REQUIREMENT='只生成 3 个场景的七年级勾股定理互动课，包含一个情境引入和一个例题；每个场景都必须包含一张 AI 生成的示意图。'
$env:OPENMAIC_REPORT='docs/reports/m3-3-warning.json'
pnpm openmaic:real
```

脚本断言 `state=succeeded_with_warning`、warning 非空、内容 `review` 且 description 含“带警告”，并写 JSON 报告。

### 2.6 清理

- 删除 `openai-image` provider 与 `slots.image`；
- 删除 `OPENAI_IMAGE_FAKE_KEY`；
- 重启 OpenMAIC，重新跑一次无 warning 的短生成，确认基线未受影响（报告 `docs/reports/m3-3-baseline-restored.json`）。

---

## 3. 验收项二：A/B 上游 owner 隔离

### 3.1 目标

证明 A 机构的素材、run、classroom 不能被 B 机构读取；隔离不能只依赖主应用 `org_id`。

### 3.2 方案选择

| 方案 | 做法 | 隔离强度 | 适用 |
|---|---|---|---|
| A（推荐） | 两个 OpenMAIC 实例，同一数据库，`OWNER_SINGLE_USER_ID=owner-a/owner-b` | 上游 owner 行级隔离 | 验证 owner fence |
| B（备选） | 两个实例，各自独立数据库 | 部署级隔离 | 无法覆盖 owner fence 时 |

方案 A 实际落法（本机已验证）：

```powershell
# A 实例：E:\kecheng\OpenMAIC，.env.local 中 OWNER_SINGLE_USER_ID=local
pnpm dev -- -p 3010

# B 实例：复制源码到 E:\kecheng\OpenMAIC-owner-b（排除 node_modules/.next/.git）
# node_modules 用 junction 指向 A，next.config.ts 设 turbopack.root='E:/kecheng'
# .env.local 中 OWNER_SINGLE_USER_ID=owner-b，DATABASE_URL 与 A 相同
& "E:\kecheng\OpenMAIC-owner-b\node_modules\.bin\next.cmd" dev -p 3011
```

> Turbopack 不接受指向 root 之外的 node_modules 符号链接，因此 B 实例的 `next.config.ts` 需要把 `turbopack.root` 提到 `E:/kecheng`；webpack 模式在 Edge instrumentation 上无法解析 `fs`，不可用。

### 3.3 测试步骤

1. 启动 A/B 实例，确认两个 `/api/health` 均正常。
2. 主应用创建机构 A、B 及各自用户。
3. 绑定：A → `http://127.0.0.1:3010`，B → `http://127.0.0.1:3011`。
4. A 上传素材 `mat_A`。
5. B 调用 `GET /api/materials?scope=library`：
   - 不得包含 `mat_A`。
6. B 调用 `GET /api/materials/{mat_A}`：
   - 预期 404，不能泄露是否存在。
7. A 创建生成任务，得到 `run_A`、`stage_A`。
8. B 调用：
   - `GET /api/generate-classroom/{run_A}` → 404
   - `POST /api/generation-runs/{run_A}/retry` → 404
   - `GET /api/stages` → 不含 `stage_A`
   - `PATCH /api/stages/{stage_A}` → 404
   - `GET /classroom/{stage_A}` → 页面外壳可返回 200，但不得包含课程数据
9. 主应用 B 上下文：
   - `GET /api/openmaic/generations/{job_A}` → 404
   - B 的内容列表不包含 A 生成的内容
10. A 正常轮询直到任务完成，确认 A 自身仍可读取。

> **能力式读取**：上游课堂文档按 id 读取是刻意设计（`lib/server/agent-runtime/owner-scoped-documents.ts`：持有 id 即可读、不可写）。因此 `GET /api/stages/{stage_A}` 在 B 实例返回 200 属于真实语义，不作为越权失败；隔离断言落在素材、run/job、课堂**列表**与**写入**上，classroom URL 由主应用按 org 授权后才下发。

### 3.4 预期结果

| 检查 | 预期 |
|---|---|
| B 素材列表 | 不含 A 素材 |
| B 读取 A 素材 | 404 |
| B 读取 A run | 404 |
| B 重试 A run | 404 |
| B 课堂列表 | 不含 A 课堂 |
| B 修改 A 课堂 | 404 |
| B 打开 A classroom 页面 | 不含课程数据（可读 id 属上游能力式设计） |
| 主应用 B 读取 A job | 404 |
| B 内容列表 | 不含 A 内容 |
| A 读取自身 run/内容 | 正常 |

### 3.5 失败判定

- B 能列出/读取/重试 A 的素材或 run；
- B 能修改 A 的课堂，或课堂列表出现 A 的课堂；
- 两个实例实际解析为同一 owner（B 读取自身素材将失败，或 A 素材返回 200）；
- 主应用仅靠 RLS 拒绝，但上游直接请求可越权；
- 主应用 B 上下文能读取 A 的 job/内容。

### 3.6 自动化

`scripts/openmaic-owner-isolation-test.mjs`（已实现）：

- 环境变量：`OPENMAIC_A_BASE_URL`（默认 3010）、`OPENMAIC_B_BASE_URL`（默认 3011）、`OPENMAIC_A_OWNER`、`OPENMAIC_B_OWNER`；
- 基线 artifact 从 `docs/reports/m3-3-real-openmaic.json` 读取 `runId` / `classroomId` / job / content；
- 执行 3.3 全部断言（含能力式读取说明）；
- 写 `docs/reports/m3-3-owner-isolation.json`。

```powershell
node scripts/openmaic-owner-isolation-test.mjs
```

---

## 4. 执行顺序

1. 先完成 warning 测试（单实例，改动小），恢复基线。
2. 再完成 owner 隔离测试（双实例）。
3. 两项都通过后，更新 `WORK-PLAN.md` M3-3 证据与 `OPENMAIC-CONTRACT.md` 验收勾选。

建议命令：

```bash
pnpm typecheck
pnpm lint
pnpm e2e:openmaic          # 契约桩回归
pnpm openmaic:real         # 真实单实例冒烟
# 新增脚本
node scripts/openmaic-warning-test.mjs
node scripts/openmaic-owner-isolation-test.mjs
```

---

## 5. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| 单场景 60 秒超时 | 生成暂停 | 用 `retry` 复用原 run；优先 `deepseek-flash` |
| 生成耗时较长 | 测试超时 | 需求限制 3 个场景；轮询上限 30 分钟 |
| TTS 失败被当成 warning | 实测会整单暂停 | 用图像媒体失败诱导 warning，不配 `slots.tts` |
| `OWNER_SINGLE_USER_ID` 被 `.env.local` 覆盖 | A/B 实际同 owner | 为 B 实例单独写 `.env.local`；用“B 读取自身素材”自证 |
| 媒体能力未开启 | 不产生媒体失败 | 检查 `/api/health` 的 `capabilities.imageGeneration=true` |
| 模型未按需求产出 `mediaGenerations` | 无 warning | 需求显式要求每个场景配图；报告中记录 outline 媒体数 |
| DeepSeek 限流/余额 | 生成失败 | 检查 `MISSING_MODEL`/401/429；预留重试 |

---

## 6. 通过标准

- warning：真实上游返回 warning，主应用 `state=succeeded_with_warning`，内容进入 `review`，审计与 `external_refs` 均记录 warning。
- owner 隔离：A/B 的素材、run/job、课堂列表与写入、内容均双向隔离；课堂按 id 读取属上游能力式设计，不入隔离断言。
- 两项均生成 JSON 报告，并在 `WORK-PLAN.md` 记录命令与结果。

---

## 7. 执行结果（2026-11-18）

| 项 | 结果 | 证据 |
|---|---|---|
| 真实 warning | **通过 6/6** | `docs/reports/m3-3-warning.json`：`state=succeeded_with_warning`；warning=`3 of 3 images and videos could not be generated …`；内容 `review`；description “带警告”；`external_refs.metadata.warning` 非空；审计 `openmaic.generation_succeeded_with_warning` |
| A/B owner 隔离 | **通过 22/22** | `docs/reports/m3-3-owner-isolation.json`：B 读取 A 素材/run/job/retry 均 404；B 课堂列表不含 A；B 修改 A 课堂 404；B 读取自身素材 200；主应用 B 机构读取 A job/内容 404 |
| 基线恢复 | 见 `docs/reports/m3-3-baseline-restored.json` | 清理图像 provider/假 Key 后短生成应回到普通 `succeeded` |

关键结论：

- TTS 旁白失败是**步骤失败**（run `paused`），不是 warning；warning 的真实来源是媒体项失败（图像/视频 checkpoint `failed`）或旁白 `narrationUnvoiced`。
- 上游课堂文档按 id 读取是能力式访问；A/B 隔离依赖 owner fence 的列表与写入，以及主应用不向越权 org 下发 classroom URL。
