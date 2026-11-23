# P0 学科候选课标映射预审报告

生成日期：2026-11-23

> 这是 AI/规则预审建议，不是教研签字。预审结果已于 2026-11-23 按项目负责人指定的审核人 `lltjyc@gitee.com` 落库，见 [r1-p0-standards-application.json](./r1-p0-standards-application.json)。

## 汇总

- 待审映射：54 条（物理 33、化学 21）。
- 建议确认：45 条。
- 建议改映射：4 条。
- 建议拒绝：5 条。

| 学科 | 合计 | 确认 | 改映射 | 拒绝 |
|---|---:|---:|---:|---:|
| physics | 33 | 30 | 2 | 1 |
| chemistry | 21 | 15 | 2 | 4 |

## 需重点人工复核

| 学科 | 课标 | 当前 KP | 建议 | 目标 KP | 理由 |
|---|---|---|---|---|---|
| physics | 2.4.4 | lb_wuli-9_induction 导线在磁场中 | remap | qbank-physics-ph-52 | 课标为通电导线在磁场中受力（电动机原理）；当前 KP 位于“磁生电/电磁感应”，建议改映射到“电磁感应与电动机”（备选 lb_wuli-9_simplemotor）。 |
| physics | 3.4.5 | qbank-physics-ph-33 功率 | remap | qbank-physics-ph-48 | 课标为电功和电功率；当前 KP 是机械功率（八年级功和机械能），建议改映射到“电功与电功率”。 |
| physics | 2.2.3 | lb_wuli-8x_buoyancy 探究浮力大小与哪些因素有关 | reject | - | 课标为重力、弹力、摩擦力；KP 为浮力，主题不一致。 |
| chemistry | 1.2.4 | qbank-chemistry-che-35 溶质质量分数的计算 | remap | qbank-chemistry-che-36 | 课标为配制一定溶质质量分数的溶液；当前 KP 是溶质质量分数计算，建议改映射到“溶液的配制与稀释计算”。 |
| chemistry | 1.2.5 | qbank-chemistry-che-37 常见的酸 | remap | qbank-chemistry-che-40 | 课标为酸碱指示剂/pH 检验溶液酸碱性；当前 KP 为常见的酸，建议改映射到“溶液的酸碱性与 pH”。 |
| chemistry | 2.2.1 | qbank-chemistry-che-22 一氧化碳的性质 | reject | - | 课标只涉及空气、氧气、二氧化碳，未涉及一氧化碳。 |
| chemistry | 4.2.1 | qbank-chemistry-che-24 燃烧的条件与灭火 | reject | - | 课标为化学变化特征与反应类型；燃烧条件属于另一条课标/知识点。 |
| chemistry | 1.2.4 | qbank-chemistry-che-13 元素质量分数的计算 | reject | - | 课标为配制溶质质量分数溶液，与元素质量分数计算无关。 |
| chemistry | 3.2.3 | qbank-chemistry-che-17 水的组成 | reject | - | 课标为物质组成的表示（化学式、化合价、相对分子质量），与水的组成无关。 |

## 全部预审结论

| # | 学科 | 课标 | KP | 当前置信度 | 建议 | 目标 KP |
|---:|---|---|---|---:|---|---|
| 1 | physics | 2.2.3 | lb_wuli-8x_friction 探究滑动摩擦力 | 0.79 | confirm | - |
| 2 | physics | 2.2.3 | qbank-physics-ph-23 摩擦力 | 0.79 | confirm | - |
| 3 | physics | 2.2.8 | qbank-physics-ph-27 液体压强 | 0.79 | confirm | - |
| 4 | physics | 2.2.8 | qbank-physics-ph-28 大气压强 | 0.79 | confirm | - |
| 5 | physics | 2.2.8 | qbank-physics-ph-29 流体压强与流速 | 0.79 | confirm | - |
| 6 | physics | 2.2.9 | lb_wuli-8x_buoyancy 探究浮力大小与哪些因素有关 | 0.79 | confirm | - |
| 7 | physics | 2.2.9 | qbank-physics-ph-30 阿基米德原理 | 0.79 | confirm | - |
| 8 | physics | 2.2.9 | qbank-physics-ph-31 物体的浮沉条件 | 0.79 | confirm | - |
| 9 | physics | 2.3.2 | qbank-physics-ph-05 声音的特性 | 0.79 | confirm | - |
| 10 | physics | 2.3.3 | lb_wuli-8s_refraction 光的折射 | 0.79 | confirm | - |
| 11 | physics | 2.3.3 | qbank-physics-ph-12 光的反射定律 | 0.79 | confirm | - |
| 12 | physics | 2.3.3 | qbank-physics-ph-14 光的折射 | 0.79 | confirm | - |
| 13 | physics | 2.3.5 | qbank-physics-ph-16 凸透镜成像规律 | 0.79 | confirm | - |
| 14 | physics | 2.4.4 | lb_wuli-9_induction 导线在磁场中 | 0.79 | remap | qbank-physics-ph-52 |
| 15 | physics | 2.4.6 | lb_wuli-9_emwave 波长 | 0.79 | confirm | - |
| 16 | physics | 3.1.3 | qbank-physics-ph-32 功的计算 | 0.79 | confirm | - |
| 17 | physics | 3.2.2 | qbank-physics-ph-33 功率 | 0.79 | confirm | - |
| 18 | physics | 3.2.3 | qbank-physics-ph-37 机械效率 | 0.79 | confirm | - |
| 19 | physics | 3.3.2 | qbank-physics-ph-40 比热容 | 0.79 | confirm | - |
| 20 | physics | 3.4.5 | qbank-physics-ph-33 功率 | 0.79 | remap | qbank-physics-ph-48 |
| 21 | physics | 3.4.6 | qbank-physics-ph-49 焦耳定律 | 0.79 | confirm | - |
| 22 | physics | 3.2.1 | lb_wuli-8x_pendulum 动能和势能的转化 | 0.78 | confirm | - |
| 23 | physics | 2.4.3 | lb_wuli-9_solenoid 通电螺线管周围 | 0.77 | confirm | - |
| 24 | physics | 2.3.5 | lb_wuli-8s_convex 探究凸透镜成像规律的装置 | 0.75 | confirm | - |
| 25 | physics | 2.2.3 | lb_wuli-8x_buoyancy 探究浮力大小与哪些因素有关 | 0.74 | reject | - |
| 26 | physics | 2.2.4 | lb_wuli-8x_resultant 二力的合成 | 0.74 | confirm | - |
| 27 | physics | 2.2.5 | qbank-physics-ph-24 牛顿第一定律与惯性 | 0.74 | confirm | - |
| 28 | physics | 3.4.7 | qbank-physics-ph-50 家庭电路与安全用电 | 0.74 | confirm | - |
| 29 | physics | 2.1.2 | qbank-physics-ph-38 分子热运动与扩散 | 0.72 | confirm | - |
| 30 | physics | 2.3.2 | qbank-physics-ph-06 噪声的危害与控制 | 0.72 | confirm | - |
| 31 | physics | 3.6.3 | qbank-physics-ph-55 能源与可持续发展 | 0.72 | confirm | - |
| 32 | physics | 2.3.4 | qbank-physics-ph-13 平面镜成像特点 | 0.70 | confirm | - |
| 33 | physics | 3.4.4 | qbank-physics-ph-44 串联与并联电路 | 0.70 | confirm | - |
| 34 | chemistry | 1.2.4 | qbank-chemistry-che-35 溶质质量分数的计算 | 0.79 | remap | qbank-chemistry-che-36 |
| 35 | chemistry | 1.2.5 | qbank-chemistry-che-37 常见的酸 | 0.79 | remap | qbank-chemistry-che-40 |
| 36 | chemistry | 1.2.7 | lb_huaxue-9x_crudesalt 过滤 | 0.79 | confirm | - |
| 37 | chemistry | 2.2.1 | qbank-chemistry-che-05 氧气的性质与用途 | 0.79 | confirm | - |
| 38 | chemistry | 2.2.1 | qbank-chemistry-che-21 二氧化碳的性质与用途 | 0.79 | confirm | - |
| 39 | chemistry | 2.2.2 | lb_huaxue-9x_crudesalt 过滤 | 0.79 | confirm | - |
| 40 | chemistry | 2.2.2 | qbank-chemistry-che-17 水的组成 | 0.79 | confirm | - |
| 41 | chemistry | 2.2.2 | qbank-chemistry-che-35 溶质质量分数的计算 | 0.79 | confirm | - |
| 42 | chemistry | 2.2.3 | qbank-chemistry-che-29 金属活动性顺序及其应用 | 0.79 | confirm | - |
| 43 | chemistry | 2.2.4 | qbank-chemistry-che-37 常见的酸 | 0.79 | confirm | - |
| 44 | chemistry | 3.2.3 | qbank-chemistry-che-12 相对分子质量的计算 | 0.79 | confirm | - |
| 45 | chemistry | 4.2.2 | qbank-chemistry-che-14 质量守恒定律 | 0.79 | confirm | - |
| 46 | chemistry | 2.2.1 | qbank-chemistry-che-22 一氧化碳的性质 | 0.77 | reject | - |
| 47 | chemistry | 2.2.3 | qbank-chemistry-che-28 金属的化学性质 | 0.77 | confirm | - |
| 48 | chemistry | 2.2.3 | qbank-chemistry-che-27 金属的物理性质与合金 | 0.75 | confirm | - |
| 49 | chemistry | 1.2.5 | qbank-chemistry-che-40 溶液的酸碱性与 pH | 0.74 | confirm | - |
| 50 | chemistry | 4.2.1 | qbank-chemistry-che-42 复分解反应及其发生条件 | 0.74 | confirm | - |
| 51 | chemistry | 4.2.1 | qbank-chemistry-che-24 燃烧的条件与灭火 | 0.72 | reject | - |
| 52 | chemistry | 1.2.4 | qbank-chemistry-che-13 元素质量分数的计算 | 0.70 | reject | - |
| 53 | chemistry | 3.2.3 | qbank-chemistry-che-11 化学式与化合价 | 0.70 | confirm | - |
| 54 | chemistry | 3.2.3 | qbank-chemistry-che-17 水的组成 | 0.70 | reject | - |

## 下一步

1. 教研逐条复核 `data/incoming/standards-review/p0-prereview.csv`。
2. 对确认行填写 `reviewer_email`，并把 `confidence` 改为 `proposed_confidence`（0.9）。
3. 对改映射行，把 `kp_id` 改为 `proposed_kp_id`，再按确认行处理。
4. 过滤 `proposed_decision=confirm` 后导入：

```bash
pnpm --filter @k12/db exec tsx src/etl/curriculum-standards.ts --file=<确认文件.csv>
```

预审明细：`data/incoming/standards-review/p0-prereview.csv`。
