# 学科上线门禁（SUBJECT-ONBOARDING）

| 项目 | 内容 |
|---|---|
| 用途 | 每个学科打开 `FEATURE_SUBJECT_*` 前的统一检查表 |
| 依据 | [REMAINING-WORK-PLAN.md](./REMAINING-WORK-PLAN.md) R1-7 |
| 证据 | `docs/reports/r1-subject-readiness.json`、`docs/reports/r1-subject-eval-<subject>.json`、`docs/reports/r2-science-content-review.json` |
| 更新日期 | 2026-11-22 |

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

## 2. 当前就绪度（2026-11-22）

| 学科 | 题审覆盖 | 先修覆盖 | 课标覆盖 | 诊断案例 | 阻塞项 |
|---|---|---|---|---|---|
| 数学 math | 12.20% | 94.05% | 93.94% | 20 | questionReview（taxonomy 3,621 题仍为草稿） |
| 语文 chinese | 100% | 97.73% | 0% | 0 | standards、diagnosisEval |
| 英语 english | 100% | 97.92% | 0% | 0 | standards、diagnosisEval |
| 物理 physics | 100% | 36.91% | 0% | 0 | prerequisites、standards、diagnosisEval |
| 化学 chemistry | 100% | 54.76% | 0% | 0 | prerequisites、standards、diagnosisEval |
| 生物 biology | 100% | 98.00% | 0% | 0 | standards、diagnosisEval |
| 历史 history | 100% | 98.00% | 0% | 0 | standards、diagnosisEval |
| 地理 geography | 100% | 97.87% | 0% | 0 | standards、diagnosisEval |
| 道德与法治 morals | 100% | 98.00% | 0% | 0 | standards、diagnosisEval |
| 科学 science | 100% | 97.50% | 0% | 0 | standards、diagnosisEval |

> 说明：数学题审覆盖按 `published + verified + verified_by` 统计；taxonomy 3,621 题保留既有 draft 白名单，需 R1-5 统一审核后重新统计。物理/化学的先修覆盖率低，是因为 livebook 教材结构知识点（物理 93、化学 37）尚未接入先修图。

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
- 物理/化学需要先把 livebook 知识点接入先修图，再做分学科评测。
