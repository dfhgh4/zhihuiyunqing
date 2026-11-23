# 候选课标映射教研确认待办（R1-2）

生成时间：2026-11-23T08:38:28.117Z

## 范围与规则

- 覆盖：9 个非数学学科。
- 候选映射：211 条（confidence < 0.8）。
- 未映射知识点：425 个。
- 待办合计：636 条。
- 数学 `taxonomy*` 来源已视为已整理，不进入本清单。
- 只有 `confidence >= 0.8` 且有审核人记录，才计入 `confirmedCoverage`。

## 按学科汇总

| 优先级 | 学科 | 候选映射 | 高置信 | 中置信 | 低置信 | 未映射 KP | 合计 | 清单 |
|---|---|---:|---:|---:|---:|---:|---:|---|
| P0 | 物理 (physics) | 33 | 31 | 2 | 0 | 118 | 151 | [physics.csv](../data/incoming/standards-review/physics.csv) |
| P0 | 化学 (chemistry) | 21 | 18 | 3 | 0 | 67 | 88 | [chemistry.csv](../data/incoming/standards-review/chemistry.csv) |
| P1 | 语文 (chinese) | 16 | 11 | 5 | 0 | 34 | 50 | [chinese.csv](../data/incoming/standards-review/chinese.csv) |
| P1 | 英语 (english) | 4 | 4 | 0 | 0 | 44 | 48 | [english.csv](../data/incoming/standards-review/english.csv) |
| P2 | 生物 (biology) | 26 | 20 | 6 | 0 | 32 | 58 | [biology.csv](../data/incoming/standards-review/biology.csv) |
| P2 | 科学 (science) | 38 | 23 | 15 | 0 | 28 | 66 | [science.csv](../data/incoming/standards-review/science.csv) |
| P2 | 历史 (history) | 21 | 14 | 7 | 0 | 32 | 53 | [history.csv](../data/incoming/standards-review/history.csv) |
| P2 | 地理 (geography) | 7 | 6 | 1 | 0 | 40 | 47 | [geography.csv](../data/incoming/standards-review/geography.csv) |
| P2 | 道德与法治 (morals) | 45 | 32 | 13 | 0 | 30 | 75 | [morals.csv](../data/incoming/standards-review/morals.csv) |
| 合计 | - | 211 | 159 | 52 | 0 | 425 | 636 | [standards-review-all.csv](../data/incoming/standards-review/standards-review-all.csv) |

## 使用方式

1. 按学科打开 `data/incoming/standards-review/<subject>.csv`，或使用全量文件筛选。
2. `confirm_mapping` 行：`decision` 填 `confirm` / `reject` / `remap`。
   - `confirm`：把 `confidence` 改为 `0.9`，填写 `reviewer_email`（会写入映射备注）。
   - `reject`：不要导入该行。
   - `remap`：填写 `correct_kp_id`，并把 `kp_id` 改为正确知识点。
3. `add_mapping` 行：填写 `standard_code`、`standard_text`、`stage`、`source_page`，或填 `decision=no_standard`。
4. 审核完成后，按 `decision=confirm` 过滤出确认行，另存为 `data/incoming/standards-confirmed-<subject>.csv`。
5. 导入确认行：

```bash
pnpm --filter @k12/db exec tsx src/etl/curriculum-standards.ts --file=<确认文件.csv>
pnpm --filter @k12/db exec tsx src/etl/curriculum-standards.ts
```

6. 验收：`docs/reports/r1-multi-subject-standards.json` 中该学科 `confirmedCoverage >= 0.8`。

## 字段说明

| 字段 | 说明 |
|---|---|
| `todo_id` | 稳定待办编号：`R1-2-<subject>-M###` 为映射确认，`K###` 为补映射 |
| `priority` | P0 物理/化学，P1 语文/英语，P2 其他学科 |
| `task_type` | `confirm_mapping` 或 `add_mapping` |
| `decision` | 待填写：`confirm` / `reject` / `remap` / `add` / `no_standard` |
| `standard_*` | 课标编号、原文、学段、页码、来源版本 |
| `kp_*` | 知识点编号、名称、年级、章节、领域 |
| `confidence` | 当前规则映射置信度；确认后改为 `0.9` |
| `correct_kp_id` | `remap` 时填写正确知识点 |
| `confirmed_confidence` | 可选的确认后置信度；不填则以 `confidence` 为准 |
| `reviewer_email` | 审核人邮箱；导入时写入 `kp_standards.note` 的 `reviewer=` 字段 |
| `review_note` | 审核备注/依据；导入时写入 `kp_standards.note` 的 `review=` 字段 |

## 验收标准

- 每科 `confirmedCoverage >= 0.8`。
- 每条确认映射都有 `reviewer_email`。
- `reject` / `no_standard` 行有 `review_note` 说明原因。
- 确认后的 CSV 能被 `curriculum-standards` 导入且无错误行。

