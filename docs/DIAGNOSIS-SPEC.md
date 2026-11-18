# 诊断规则规格（diagnosis-rules-v1）

| 项目 | 内容 |
|---|---|
| 规则版本 | `diagnosis-rules-v1` |
| 图谱版本 | `taxonomy@402572c` |
| 状态 | 冻结（2026-11-18） |
| 实现 | `packages/domain/src/diagnosis.ts`、`apps/web/lib/diagnosis-service.ts` |
| 数据集 | `eval_datasets(name='m1-student-cases', version='1.0')` |
| 评测脚本 | `packages/db/src/eval/diagnosis-eval.ts` |

> 本文冻结 M1 的规则诊断行为。任何影响状态、候选排序或补测数量的修改，必须提升规则版本并重跑 20 案例评测。

---

## 1. 范围

- 学科：初中数学（`subject_id='math'`），首发范围为七年级上册。
- 只处理可自动判分的客观题：`fill_blank`、`single_choice`、`calculation`。
- AI 只负责解释文案，不参与状态判定、候选排序和补测选择。
- 诊断不写入掌握度；掌握度由 attempt 判分后独立重算。

---

## 2. 输入

| 输入 | 来源 | 说明 |
|---|---|---|
| 目标知识点 | 题目的 primary knowledge point | 缺失时直接进入 `review` |
| 当前作答 | `POST /api/diagnoses` 判分后的 attempt | 必须已有 `is_correct` |
| 历史作答 | 目标点 + 先修闭包内的已判分 attempt | 最多取最近 200 条 |
| 先修图 | `prerequisite_edges` | 方向：`topic_id → prerequisite_id` |
| 掌握度 | `mastery` | 只使用 `evidence_state <> 'unknown'` 且 `score <> null` |
| 规则版本 | `diagnosis-rules-v1` | 写入 `diagnoses.evidence.algorithm_version` |

---

## 3. 候选生成

从目标点沿先修边向上 BFS：

- 最大深度 5 层；同一知识点只访问一次。
- 路径强度取路径上所有边的最小值：`hard = 1.0`，`soft = 0.6`。
- 每条候选计算：

```text
gap             = mastery.score 存在 ? max(0, 1 - score) : null
proximity       = 1 / (1 + depth)
evidenceRatio   = 错题数 / 该点独立证据数（无证据 = 0）
rankingScore    = gap × pathStrength × proximity × (0.5 + 0.5 × evidenceRatio)
```

约束：

- `gap = null`（掌握度未知）时 `rankingScore = null`，不能把未知当成薄弱。
- `rankingScore` 只用于排序，不是概率，不能直接当 `confidence`。
- `directEvidenceCount` 只统计历史/补测/反例，不统计当前题。
- 排序：非空 `rankingScore` 降序；空值排在最后，并按深度升序。

---

## 4. 证据规则

| 编号 | 规则 | 结果 |
|---|---|---|
| E1 | 目标题答对 | `no_issue`，不生成根因 |
| E2 | 独立证据（按 `attempt_id + kp_id` 去重）少于 2 条 | `insufficient_evidence` |
| E3 | 候选必须是 hard 路径，且该点至少 1 条直接证据 | 只有满足才允许 `ready` |
| E4 | 纯 soft 路径或候选无直接证据 | `insufficient_evidence`，建议补测 |
| E5 | 存在 `contradiction` 证据，或 Top1 候选正确证据占比 ≥ 0.5 | `review` |
| E6 | 题目缺少 primary 知识点 | `review`，不猜根因 |

证据等级：

| 独立 attempt 数 | level |
|---|---|
| 0 | `none` |
| 1 | `low` |
| 2 | `medium` |
| ≥3 | `high` |

---

## 5. 状态机

```text
current correct ──────────────────────────────► no_issue
current wrong
  ├─ 独立证据 < 2 ─────────────────────────────► insufficient_evidence
  ├─ 存在反例 / Top1 正确占比 ≥ 0.5 ───────────► review
  ├─ 无 hard 候选或无直接证据 ──────────────────► insufficient_evidence
  └─ hard 候选 + 直接证据 + 证据 ≥ 2 ──────────► ready（root = Top1）
```

- `ready`：给出唯一根因候选 `root_kp_id`。
- `insufficient_evidence`：不给根因，返回最多 3 个补测知识点。
- `review`：不给根因，转人工复核；可能是题目映射、答案或数据问题。
- `no_issue`：目标题答对，不生成错因。

`confidence` 在 M1 固定为 `null`，表示“未校准”；不能用排序分伪造置信度。

---

## 6. 补测

- 只在 `insufficient_evidence` 或 `review` 时提供补测题。
- 优先区分 Top2 候选：优先 `gap = null`、无直接证据、深度浅的知识点。
- 每次最多 3 个知识点、5 道题；每个知识点最多 2 道题。
- 补测 attempt 的 `context='diagnostic'`，证据角色为 `probe`。
- 补测不新建诊断；提交后调用 `POST /api/diagnoses/:id/evaluate` 重新评估同一条诊断。
- 补测判分与普通 attempt 共用幂等约束，不重复计费。

---

## 7. 文案

| 状态 | 摘要文案 |
|---|---|
| `ready` | 深度 N，缺口 X，证据 M 条（错 K） |
| `insufficient_evidence` | 独立证据不足（x/2），建议补测 / 候选缺少直接证据或仅存在 soft 路径，建议补测 |
| `review` | 存在稳定正确作答的反例，需要人工复核 |
| `no_issue` | 本题作答正确，无需生成错因诊断 |
| 缺映射 | 题目知识点需要人工确认后再诊断 |

面向学生的文案不得出现“你有 XX% 的概率是粗心”之类伪概率表达。

---

## 8. 不变量

1. 目标题答对时绝不生成根因。
2. 证据不足时绝不强行给出根因。
3. `unknown` 掌握度不按 0 或 0.3 处理。
4. 诊断结论不修改 `attempts`、`mastery`、`learning_paths`。
5. 同一 `client_attempt_id` 最多产生 1 条 attempt 和 1 条对应诊断。
6. 跨用户/跨机构读取诊断返回 404。
7. AI 解释失败时，规则结果照常返回。

---

## 9. 20 案例评测

数据集：`m1-student-cases@1.0`，由 `packages/db/src/etl/student-cases.ts` 从真实先修图生成。

| 场景 | 数量 | 期望 |
|---|---|---|
| ready | 6 | 状态 ready，根因等于指定 hard 先修点 |
| insufficient_evidence | 5 | 状态 insufficient_evidence，不给根因 |
| review | 5 | 状态 review，不给根因 |
| no_issue | 4 | 状态 no_issue，不给根因 |

指标与门槛：

| 指标 | 门槛 |
|---|---|
| Conditional Top-1（仅统计预测为 ready 的案例） | ≥ 70% |
| Conditional Top-3 | ≥ 85% |
| abstention（预期证据不足中实际弃诊比例） | 100% |
| no_issue 准确率 | 100% |

说明：

- 案例是**从图谱与规则场景合成的**，用于验证实现一致性、回归排序与状态机，不替代真实学生样本。
- 若门槛未达标，报告必须列出阻断项和修复计划；不得通过放宽阈值“达标”。
- 真实学生案例接入后，应提升数据集版本，并保留合成案例作为回归基线。

---

## 10. 变更流程

1. 修改规则 → 提升 `diagnosis-rules-v1` 版本号。
2. 更新本文与 20 案例的 `rubric_version`。
3. 重跑 `pnpm --filter @k12/db db:eval:diagnosis`。
4. 记录 `eval_runs` 的算法版本、图谱版本与指标。
5. 若状态分布或 Top-1 变化超过 10%，必须人工复核原因。
