# 学科上线门禁（SUBJECT-ONBOARDING）

| 项目 | 内容 |
|---|---|
| 用途 | 每个学科打开 `FEATURE_SUBJECT_*` 前的统一检查表 |
| 依据 | [REMAINING-WORK-PLAN.md](./REMAINING-WORK-PLAN.md) R1-7 |
| 证据 | `docs/reports/r1-subject-readiness.json`、`docs/reports/r1-subject-eval-<subject>.json`、`docs/reports/r2-science-content-review.json` |
| 更新日期 | 2026-11-25 |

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

## 2. 当前就绪度（2026-11-25）

| 学科 | 题审覆盖 | 先修覆盖 | 课标覆盖 | 诊断案例 | 科学内容审核 | 阻塞项 |
|---|---|---|---|---|---|---|
| 数学 math | 12.20% | 99.89% | 97.40% | 20 | N/A | questionReview（taxonomy 3,621 题仍为草稿） |
| 语文 chinese | 100% | 100% | 100% | 0 | N/A | diagnosisEval |
| 英语 english | 100% | 100% | 87.50% | 0 | N/A | diagnosisEval（19 条跨学段映射待教研） |
| 物理 physics | 100% | 100% | 97.99% | 20（9 跨年级，内部审核人代签） | 微课已发布（待外部教研签字） | 外部教研签字（门禁外） |
| 化学 chemistry | 100% | 100% | 100% | 20（8 跨年级，内部审核人代签） | 微课已发布（待外部教研签字） | 外部教研签字（门禁外） |
| 生物 biology | 100% | 100% | 86.00% | 0 | N/A | diagnosisEval |
| 历史 history | 100% | 100% | 98.00% | 0 | N/A | diagnosisEval |
| 地理 geography | 100% | 100% | 100% | 0 | N/A | diagnosisEval |
| 道德与法治 morals | 100% | 100% | 100% | 0 | N/A | diagnosisEval |
| 科学 science | 100% | 100% | 95.00% | 0 | N/A | diagnosisEval（4 条跨学段映射待教研） |

> 说明：先修覆盖按 `topic_id` 与 `prerequisite_id` 两端去重统计；物理/化学 livebook 孤立知识点已通过 `kg-fill-v1` 接入先修图，当前两科孤立点均为 0。化学于 2026-11-25 新增 8 个高中必修 KP 与 24 条九年级 → 高一先修边（`chem-bridge-v1`，14 hard / 10 soft），KP 84 → 92、先修边 83 → 107（硬边 8 → 22），课标覆盖保持 100%。数学 54 个孤立点已通过 `math-fill-v1` 补 85 条 soft 边，业务孤立点为 0，仅保留 gate0 测试点 `cnm_gate0_001`（不计业务覆盖）。数学课标已按编码前缀修正 541 条跨学科误挂（855 → 314 条）；低置信映射为 0，未映射 KP 从 116 降至 24（拓展活动、跨学段或 Gate0 测试点），覆盖率 97.40%（900/924），门禁通过。3 条跨学段候选（2.GG.01、4.GG.21、4.NA.12）待教研确认。非数学 9 科已完成 AI 预检落库（586 条映射，覆盖 401/420 个原未映射 KP），各科覆盖率 86%–100%，均过 80% 门禁；剩余 19 个 KP 无对应课标、23 条跨学段映射（英语 19、科学 4）待教研确认；AI 预检与内部审核人记录不等同于外部教研机构签字。

> 诊断案例：物理 20 个（9 跨年级）、化学 20 个（8 跨年级），两科评测 Top-1/Top-3/abstention/no_issue 均达标，数据集 manifest 均由内部审核人 `lltjyc@gitee.com` 代签；外部教研签字仍待补。物理单科上线证据见 [r1-subject-onboarding-physics.json](./reports/r1-subject-onboarding-physics.json)。其余 7 个学科尚无诊断案例，`subject-readiness` 仍报 `diagnosisEval`。

> 开关回归（2026-11-25，物理）：关闭 `FEATURE_SUBJECT_PHYSICS` 时练习取题、诊断会话、学习路径均返回 403 `FORBIDDEN`；开启后练习取到 2 道题、诊断会话创建成功（201）、学习路径生成 5 项，开启/关闭各 3/3 通过。证据见 [disabled 报告](./reports/r1-subject-switch-regression-physics-disabled.json)、[enabled 报告](./reports/r1-subject-switch-regression-physics-enabled.json)。

## 3. 打开开关前的操作

```bash
# 1. 重新计算就绪度
pnpm db:subject-readiness

# 2. 多学科闭环回归
node scripts/multi-subject-e2e.mjs

# 3. 分学科诊断评测
pnpm --filter @k12/db db:eval:diagnosis -- --subject=physics

# 4. 汇总单科上线证据
pnpm subject:onboarding -- --subject=physics

# 5. 开关回归（需分别以关闭/开启环境变量启动 Web）
pnpm subject:switch-regression -- --subject=physics --mode=disabled --base-url=http://localhost:3100
pnpm subject:switch-regression -- --subject=physics --mode=enabled --base-url=http://localhost:3101

# 6. 通用门禁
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

- 物理、化学通过代码与数据门禁（`subject-readiness` READY）；物理开关回归开启/关闭各 3/3 通过。两科的外部教研签字仍未完成，不能据此直接打开开关。
- 其余学科主要缺口是分学科诊断案例：语文、英语、生物、历史、地理、道德与法治、科学均需先补齐 20 个案例与评测。
- 数学是图谱与评测最完整的学科，但 taxonomy 题目尚未完成 `published + verified + verified_by` 全量审核（12.20%）。
- 物理/化学的先修图已补全（孤立点均为 0），化学高中衔接后跨年级诊断案例已可生成；数学业务孤立点也已清零（保留 gate0 测试点，覆盖 99.89%）。
