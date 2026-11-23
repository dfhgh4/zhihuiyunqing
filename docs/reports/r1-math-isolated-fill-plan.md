# 数学孤立知识点补边方案（R1-1）

生成日期：2026-11-23

> 状态：**已按提案落库（2026-11-23）**。85 条 `math-fill-v1` soft 边已写入，数学业务孤立点为 0；校验记录见 [r1-math-fill-application.json](./r1-math-fill-application.json)。

## 1. 补边前现状

- 数学知识点：924 个；先修边：1459 条；孤立知识点：54 个；先修覆盖率：94.16%。
- 54 个孤立点中：
  - 53 个是题库侧 `qbank-math-cz-sx-*`（`source=imported`）。
  - 1 个是 `cnm_gate0_001`（gate0 测试知识点）。
- 54 个孤立点都已有题目链接（3–28 条），不是空节点。
- 孤立原因：题库知识点没有和 `taxonomy@402572c` 的数学图谱对接，不是题目缺失。
- 补边后：先修边 1,544 条（hard 1,219 / soft 325）；孤立知识点 1 个（`cnm_gate0_001`，测试点）；业务孤立点 0；先修覆盖率 99.89%。

## 2. 分类结果

| 类型 | 数量 | 处理策略 |
|---|---:|---|
| alias（同义点） | 33 | 复制 taxonomy 目标点的入边到孤立点；目标点为根时退化为 `Q -> T` |
| near（应用/子技能） | 20 | 挂到同章基础点：`Q -> T`，soft |
| test_artifact（测试点） | 1 | `cnm_gate0_001` 不计入业务覆盖率 |
| unmatched | 0 | 所有孤立点都已找到目标点 |

按年级：七年级 18、八年级 24、九年级 12。

## 3. 补边规则

- 方向：`topic_id = 孤立点 Q`，`prerequisite_id = 目标点 T` 或其先修点 P。
- 强度：全部 `soft`。
- 来源：`math-fill-v1`，审核人 `lltjyc@gitee.com`。
- alias：
  - 若目标点 T 有入边 `T -> P`，则为 Q 复制同样的边 `Q -> P`，使 Q 与 T 成为同一先修层级的兄弟节点。
  - 若 T 没有入边（根节点），退化为 `Q -> T`，并在 reason 标记 `alias-root-fallback`。
- near：直接加 `Q -> T`。
- 所有 Q 当前都无任何边，新增边不会形成环；应用后仍会跑环检测。

## 4. 提案规模

- 预计新增 **85 条 soft 边**。
- 33 个 alias 点中部分目标点有 2–3 条入边，因此边数多于点数。
- 明细：
  - [math-isolated-fill-proposals.csv](../../data/incoming/math-isolated-fill-proposals.csv)：每个孤立点的目标点、规则与边数。
  - [math-isolated-fill-edges.csv](../../data/incoming/math-isolated-fill-edges.csv)：85 条待新增边。
  - [r1-math-isolated-fill-plan.json](./r1-math-isolated-fill-plan.json)：机器可读方案。

示例：

| 孤立点 | 类型 | 目标点 | 规则 |
|---|---|---|---|
| 合并同类项 | alias | cnm_034 合并同类项 | 复制目标点入边 |
| 去括号与化简 | alias | cnm_035 去括号法则 | 复制目标点入边 |
| 平方差公式 | alias | cnm_147 平方差公式 | 复制目标点入边 |
| 解分式方程 | alias | cnm_165 分式方程的解法与增根 | 复制目标点入边 |
| 根的判别式 | alias | cnm_223 根的判别式 | 复制目标点入边 |
| 幂的运算性质 | near | cnm_142 同底数幂的乘法 | `Q -> T` |
| 解一元一次方程 | near | cnm_041 一元一次方程的概念 | `Q -> T` |
| 全等三角形的判定 | near | cnm_126 综合运用全等判定 | `Q -> T` |
| 勾股定理求边长 | near | cnm_174 勾股定理 | `Q -> T` |
| 频数与频率 | near | cnm_297 频率的计算与意义 | `Q -> T` |

## 5. 为什么不直接合并知识点

直接把题库知识点合并到 taxonomy 知识点，需要：

1. 重挂 `question_knowledge_points`；
2. 迁移历史掌握度/答题证据；
3. 删除题库知识点；
4. 处理题库侧按知识点统计的报表。

这会改变题目归属和历史口径。当前方案先补边、保留题目归属，风险更小；后续如果要统一重复节点，可另开一次数据迁移。

## 6. 实施步骤

1. 教研/项目负责人复核两个 CSV。
2. 用新增 ETL（建议 `math-fill` 模式）按 `math-isolated-fill-edges.csv` 写入；写入时：
   - `source=math-fill-v1`；
   - `strength=soft`；
   - `reason` 保留目标点与审核人。
3. 应用后验证：
   - 数学孤立点（不含 `cnm_gate0_001`）为 0；
   - 图无环、无自环、无重复边；
   - 数学先修覆盖率达到 100%；
   - 题目-知识点链接数量不变。
4. 重跑：
   - `pnpm --filter @k12/db exec tsx src/etl/prerequisites.ts`
   - `pnpm db:subject-readiness`
5. 更新 `r1-multi-subject-prerequisites.json`、`r1-subject-readiness.json` 和上线就绪表。

## 7. 验收标准

- 业务口径（排除 gate0 测试点）数学孤立知识点 = 0。
- 数学先修覆盖 99.89%（923/924，`cnm_gate0_001` 按约定保留）。
- 先修图环数 = 0。
- 85 条新增边全部可追溯到来源知识点与目标点。
- 题目链接数不变（4,122）。

## 8. 回滚

```sql
delete from prerequisite_edges where source = 'math-fill-v1';
```

## 9. 风险与待复核项

- alias 复制入边可能把目标点的多条先修边全部复制给 Q；需要教研确认这些先修关系对 Q 同样成立。
- near 边只表示“应用/子技能依赖基础点”，强度 soft，诊断会偏保守。
- 统计与概率类（频数与频率、抽样调查、方差等）taxonomy 对应关系较弱，已标为 near，需重点复核。
- `cnm_gate0_001` 是测试点，不应计入业务覆盖率，也不应为了凑 0 孤立点而强行补边。

## 10. 落库结果（2026-11-23）

- 写入：85 条 `source=math-fill-v1`、`strength=soft` 边，审核人 `lltjyc@gitee.com`。
- 数学：1,544 条边（hard 1,219 / soft 325）；孤立知识点 1 个（`cnm_gate0_001`）；业务孤立点 0；覆盖 99.89%。
- 全图：2,097 条边、0 环、0 自环、0 重复对；数学题目-知识点链接保持 4,122。
- 校验记录：[r1-math-fill-application.json](./r1-math-fill-application.json)；图谱报告：[r1-multi-subject-prerequisites.json](./r1-multi-subject-prerequisites.json)；就绪度：[r1-subject-readiness.json](./r1-subject-readiness.json)。
- 回滚：`delete from prerequisite_edges where source = 'math-fill-v1';`
