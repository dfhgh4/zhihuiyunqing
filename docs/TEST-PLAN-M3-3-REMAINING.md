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

使用**无效的 TTS Key** 触发旁白缺失（`narrationUnvoiced`），而不是伪造上游响应：

1. 在 `E:\kecheng\OpenMAIC\.env.local` 增加：

```env
OPENAI_TTS_FAKE_KEY=sk-invalid-warning-test
```

2. 在 `openmaic.yml` 增加 TTS provider 与槽位：

```yaml
providers:
  deepseek:
    preset: deepseek
    apiKey: ${DEEPSEEK_API_KEY}
    models: [deepseek-v4-pro, deepseek-flash]
  openai-tts:
    preset: openai-tts
    apiKey: ${OPENAI_TTS_FAKE_KEY}
    models: [gpt-4o-mini-tts]

slots:
  llm: deepseek:deepseek-flash
  tts: openai-tts:gpt-4o-mini-tts
```

3. 重启 OpenMAIC，确认 `/api/health` 可访问。
4. 新建测试机构并绑定 3010。
5. 用短需求创建生成任务，轮询到终态。

### 2.3 预期结果

| 检查 | 预期 |
|---|---|
| 上游 job `status` | `succeeded` |
| 上游 `result.warning` | 非空，包含 `left without narration` |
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

### 2.5 自动化建议

新增 `scripts/openmaic-warning-test.mjs`：

- 复用 `openmaic-real-smoke.mjs` 的登录、建机构、绑定、轮询逻辑；
- 断言上表字段；
- 写 `docs/reports/m3-3-warning.json`；
- 测试结束后移除 TTS 槽位与假 Key，重启服务恢复基线。

### 2.6 清理

- 删除 `openai-tts` provider 与 `slots.tts`；
- 删除 `OPENAI_TTS_FAKE_KEY`；
- 重启 OpenMAIC，重新跑一次无 warning 的短生成，确认基线未受影响。

---

## 3. 验收项二：A/B 上游 owner 隔离

### 3.1 目标

证明 A 机构的素材、run、classroom 不能被 B 机构读取；隔离不能只依赖主应用 `org_id`。

### 3.2 方案选择

| 方案 | 做法 | 隔离强度 | 适用 |
|---|---|---|---|
| A（推荐） | 两个 OpenMAIC 实例，同一数据库，`OWNER_SINGLE_USER_ID=owner-a/owner-b` | 上游 owner 行级隔离 | 验证 owner fence |
| B（备选） | 两个实例，各自独立数据库 | 部署级隔离 | 无法覆盖 owner fence 时 |

方案 A 启动示例：

```powershell
# A 实例
$env:OWNER_SINGLE_USER_ID='owner-a'
pnpm dev -- -p 3010

# B 实例（新终端）
$env:OWNER_SINGLE_USER_ID='owner-b'
pnpm dev -- -p 3011
```

> 若 `.env.local` 覆盖了进程环境变量，改用独立数据库方案 B：
> `openmaic_a`、`openmaic_b`，两实例使用不同 `DATABASE_URL`。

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
   - `GET /classroom/{stage_A}` → 404 或等价“不存在”
9. 主应用 B 上下文：
   - `GET /api/openmaic/generations/{job_A}` → 404
   - B 的内容列表不包含 A 生成的内容
10. A 正常轮询直到任务完成，确认 A 自身仍可读取。

### 3.4 预期结果

| 检查 | 预期 |
|---|---|
| B 素材列表 | 不含 A 素材 |
| B 读取 A 素材 | 404 |
| B 读取 A run | 404 |
| B 重试 A run | 404 |
| B 打开 A classroom | 404 |
| 主应用 B 读取 A job | 404 |
| B 内容列表 | 不含 A 内容 |
| A 读取自身 run/内容 | 正常 |

### 3.5 失败判定

- B 能列出/读取/重试 A 的素材或 run；
- 两个实例实际解析为同一 owner（检查 `OWNER_SINGLE_USER_ID` 是否生效）；
- 主应用仅靠 RLS 拒绝，但上游直接请求可越权；
- 跨实例 classroom URL 可访问。

### 3.6 自动化建议

新增 `scripts/openmaic-owner-isolation-test.mjs`：

- 环境变量：`OPENMAIC_A_BASE_URL`、`OPENMAIC_B_BASE_URL`；
- 创建 A/B 机构与绑定；
- 执行 3.3 全部断言；
- 写 `docs/reports/m3-3-owner-isolation.json`；
- 只让 A 生成一次，B 只做越权读取，控制耗时。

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
| 无效 TTS Key 被上游忽略 | 不产生 warning | 检查 `/api/health` capabilities 的 `tts` 是否为 true |
| `OWNER_SINGLE_USER_ID` 被 `.env.local` 覆盖 | A/B 实际同 owner | 改用独立数据库方案 B，或为每个实例单独启动环境 |
| 媒体能力未开启 | 不产生媒体失败 | warning 测试必须让 `tts` 槽位生效 |
| DeepSeek 限流/余额 | 生成失败 | 检查 `MISSING_MODEL`/401/429；预留重试 |

---

## 6. 通过标准

- warning：真实上游返回 warning，主应用 `state=succeeded_with_warning`，内容进入 `review`，审计与 `external_refs` 均记录 warning。
- owner 隔离：A/B 的素材、run、classroom、内容全部双向不可读；上游直接请求与主应用 API 均返回 404。
- 两项均生成 JSON 报告，并在 `WORK-PLAN.md` 记录命令与结果。
