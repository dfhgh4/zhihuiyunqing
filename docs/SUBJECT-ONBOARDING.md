# 学科上线门禁（SUBJECT-ONBOARDING）

| 项目 | 内容 |
|---|---|
| 用途 | 每个学科打开 `FEATURE_SUBJECT_*` 前的统一检查表 |
| 依据 | [REMAINING-WORK-PLAN.md](./REMAINING-WORK-PLAN.md) R1-7 |
| 证据 | `docs/reports/r1-subject-readiness.json`、`docs/reports/r1-subject-eval-<subject>.json`、`docs/reports/r2-science-content-review.json` |
| 更新日期 | 2026-11-24 |

## 1. 上线检查表

每科必须同时满足：

- [ ] 题库导入，且 `published + verified + verified_by` 覆盖率 ≥95%（R1-5）
- [ ] 先修边覆盖 ≥80%，无环（R1-1）
- [ ] 课标映射覆盖 ≥80%，低置信度映射已人工确认（R1-2）
- [ ] 20 个诊断案例与评测达标（R1-6）
- [ ] `scripts/multi-subject-e2e.mjs` 通过（R1-3）
- [ ] 至少 1 个内容/微课通过审核（R2-4）
- [ ] 教研签字与日期（M5-3，R2-6）
- [ ] 打开开关后回归通过；关闭时练习/诊断/路径返回 403

## 2. 当前就绪度（2026-11-24）

| 学科 | 题审覆盖 | 先修覆盖 | 课标覆盖 | 诊断案例 | 科学内容审核 | 阻塞项 |
|---|---|---|---|---|---|---|
| 数学 math | 12.20% | 99.89% | 97.40% | 100 | N/A | questionReview（taxonomy 3,621 题仍为草稿） |
| 语文 chinese | 100% | 100% | 22.73% | 0 | N/A | standards、diagnosisEval |
| 英语 english | 100% | 100% | 29.17% | 0 | N/A | standards、diagnosisEval |
| 物理 physics | 100% | 100% | 21.48% | 0 | 微课已发布（待外部教研签字） | standards、diagnosisEval |
| 化学 chemistry | 100% | 100% | 17.86% | 0 | 微课已发布（待外部教研签字） | standards、diagnosisEval |
| 生物 biology | 100% | 100% | 32.00% | 0 | N/A | standards、diagnosisEval |
| 历史 history | 100% | 100% | 34.00% | 0 | N/A | standards、diagnosisEval |
| 地理 geography | 100% | 100% | 14.89% | 0 | N/A | standards、diagnosisEval |
| 道德与法治 morals | 100% | 100% | 38.00% | 0 | N/A | standards、diagnosisEval |
| 科学 science | 100% | 100% | 30.00% | 0 | N/A | standards、diagnosisEval |

> 说明：先修覆盖按 `topic_id` 与 `prerequisite_id` 两端去重统计；物理/化学 livebook 孤立知识点已通过 `kg-fill-v1` 接入先修图，当前两科孤立点均为 0。数学 54 个孤立点已通过 `math-fill-v1` 补 85 条 soft 边，业务孤立点为 0，仅保留 gate0 测试点 `cnm_gate0_001`（不计业务覆盖）。数学课标已按编码前缀修正 541 条跨学科误挂（855 → 314 条）；低置信映射为 0，未映射 KP 从 116 降至 24（拓展活动、跨学段或 Gate0 测试点），覆盖率 97.40%（900/924），门禁通过。3 条跨学段候选（2.GG.01、4.GG.21、4.NA.12）待教研确认。非数学学科课标覆盖仍为候选/确认混合值，尚未达到 80% 确认门禁。

## 3. 打开开关前的操作

```bash
# 1. 重新计算就绪度
pnpm db:subject-readiness

# 2. 多学科闭环回归
node scripts/multi-subject-e2e.mjs

# 3. 分学科诊断评测
pnpm --filter @k12/db db:eval:diagnosis -- --subject=physics

# 4. 通用门禁
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm gate0:smoke
```

确认全部通过后，在 `.env` 设置：

```env
FEATURE_SUBJECT_<SUBJECT>=true
```

并重启 Web 进程。未设置或为 `false` 时，练习/诊断/路径统一返回 403 `FORBIDDEN`。

## 4. 当前结论

- 10 个学科均未达到上线门禁；主要缺口是非数学课标、分学科诊断案例与教研签字。
- 数学是唯一具备完整图谱与评测的学科，但 taxonomy 题目尚未完成 `published + verified + verified_by` 全量审核。
- 物理/化学的先修图已补全（孤立点均为 0），数学业务孤立点也已清零（保留 gate0 测试点，覆盖 99.89%），当前仍需完成课标确认与分学科诊断评测。
