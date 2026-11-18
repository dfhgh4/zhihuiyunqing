# K12 诊断引擎 — 试卷批注设计系统

| 项目 | 内容 |
|---|---|
| 版本 | 1.0 |
| 更新日期 | 2026-11-17 |
| 适用范围 | 学生端、家长端、教师端共用视觉语言 |
| 关联文档 | [PAPER-ANNOTATION-PLAN.md](./PAPER-ANNOTATION-PLAN.md)、[DEVELOPMENT-PLAN.md](./DEVELOPMENT-PLAN.md) |

---

## 1. 方向

**一句话**：像一份高质量的数学练习册和批改报告，而不是通用 SaaS 卡片。

**使用场景**：学生在书桌前、自然光或台灯下做题；家长在旁边看周报；教师快速扫班级学情。界面需要有纸张的安静感，红色只承担“批改、错误、关键动作”的语义。

**模式**：Operate。优先可扫描性、状态清晰、任务完成效率，不做营销式动效和装饰。

**核心原则**：

- 纸白 + 墨黑 + 朱红，低对比网格只做底纹。
- 红色只用于错误、目标、关键动作，不铺大面积背景。
- 题号、证据、候选、掌握度都用同一套方块/细线语言。
- 不用图片、外部字体、emoji 图标；离线可用。
- 数字使用等宽数字，便于对比。

---

## 2. 颜色

定义在 `apps/web/app/globals.css` 的 `:root`。

| Token | 值 | 用途 |
|---|---|---|
| `--paper` | `#f1f0ea` | 页面底色 |
| `--paper-deep` | `#e7e6de` | 骨架屏、次级底 |
| `--sheet` | `#fbfaf6` | 答题纸、报告纸、面板 |
| `--ink` | `#161c18` | 主文字、侧栏 |
| `--ink-2` | `#3b4740` | 正文 |
| `--ink-3` | `#5d6861` | 辅助文字、说明 |
| `--line` | `#d6d8d0` | 分隔线 |
| `--line-strong` | `#b8bdb4` | 边框、强分隔 |
| `--grid` | `rgba(37,78,58,.07)` | 纸张网格 |
| `--red` | `#c23b22` | 错误、目标、危险动作 |
| `--red-ink` | `#9a2b17` | 红底标签文字（满足对比度） |
| `--red-soft` | `#f6e6e1` | 错误标签/错误结果底 |
| `--green` | `#1f6b4a` | 正确、已掌握 |
| `--green-soft` | `#e5efe8` | 正确标签/结果底 |
| `--amber` | `#8a5a00` | 警告、待确认 |
| `--amber-soft` | `#f5ecd9` | 警告底 |
| `--focus` | `#1f6b4a` | 焦点环 |

规则：

- 正文与辅助文字对比度 ≥ 4.5:1。
- 红色标签必须使用 `--red-ink`，不要用 `--red` 叠在 `--red-soft` 上。
- 掌握度/趋势不能只靠颜色，必须同时有数字或文字标签。

---

## 3. 字体

```css
--font-sans: "PingFang SC", "Microsoft YaHei", "Noto Sans SC",
  "Source Han Sans SC", system-ui, -apple-system, sans-serif;
--font-mono: "SFMono-Regular", "Cascadia Mono", Consolas, monospace;
```

- UI 全部使用系统中文无衬线，不引入网络字体。
- H1：`clamp(2rem, 4.6vw, 3.4rem)`，字重 650，字距 `-0.035em`。
- H2：`clamp(1.35rem, 2.4vw, 1.75rem)`。
- 正文 16px / 1.75；说明文字 12–13px。
- 数字：`font-variant-numeric: tabular-nums`。
- 不使用 kicker/eyebrow；标题自己承担层级。
- 页面标题、题干、sheet 标题的层级必须连续，不跳级。

---

## 4. 间距、圆角、边框、阴影

| 项 | 规则 |
|---|---|
| 基础间距 | 4 / 8 / 12 / 16 / 24 / 32 / 48 |
| 页面内边距 | `clamp(20px, 4vw, 56px)` |
| 页面底部 | 移动端预留 96px，避免底栏遮挡 |
| 圆角 | 按钮/输入/纸张 3px；不使用大圆角卡片 |
| 边框 | 1px `--line`；强调用 `--line-strong` |
| 阴影 | `0 1px 2px rgba(...,.05), 0 12px 34px rgba(...,.06)`；禁止硬偏移阴影 |
| 网格 | 页面 28px；局部纸张 24px |

---

## 5. 布局

### 桌面（≥ 960px）

- 左侧 224px 深色侧栏：品牌、主导航、工作区说明、退出。
- 主内容 `min(1120px, 100%)`，居中。
- 学习路径：内容 + 右侧摘要（sticky）。
- 诊断：摘要四列 + 证据/候选/补测。

### 平板 / 移动（< 960px）

- 侧栏隐藏，顶部深色品牌栏。
- 固定底部导航 3 项，最小 52px 高，支持 safe-area。
- 页面单列；诊断摘要、路径摘要、周报指标自动堆叠。
- 560px 以下：按钮可全宽；指标/摘要单列。

### 打印

- 诊断报告 A4；隐藏侧栏、底栏、按钮、补测区。
- 纸张白底、无网格；状态章取消旋转。
- 证据链/候选根因 `break-inside: avoid`。

---

## 6. 组件

| 组件 | 文件 | 规则 |
|---|---|---|
| 品牌 | `components/brand.tsx` | 2×2 方块标记，右上角红色；移动端隐藏副标题 |
| 应用外壳 | `components/app-shell.tsx` | 侧栏/底栏、`aria-current`、退出 |
| 页面标题 | `components/page-header.tsx` | H1 + lede + actions；无 kicker |
| 页面动作 | `components/page-actions.tsx` | 右对齐，移动端可换行 |
| 题目 | `components/question-block.tsx` | 方块题号、题干、内联 SVG 配图（`.q-figure`）、选项/输入、动作/结果 |
| 答题纸 | `components/question-sheet.tsx` | 纸张容器，题间 1px 分隔 |
| 状态章 | `components/status-stamp.tsx` | 1.5px 边框，ready/no_issue 绿，其余红/中性 |
| 证据行 | `components/evidence-row.tsx` | 对/错方框、知识点、角色、日期、标签；下方可挂 `.annotation-note` 批注 |
| 批注框 | `components/annotation-box.tsx` | 答题后出现；可见范围下拉、保存/编辑/删除；作者外只读 |
| 候选行 | `components/candidate-row.tsx` | 排名、名称、深度/证据/缺口、排序分 |
| 掌握度 | `components/mastery-bar.tsx` | 5px 条 + 数字；`WeakBar` 用于周报 |
| 数据行 | `components/data-row.tsx` | label / value，等宽数字 |
| 空态 | `components/empty-state.tsx` | 结论 + 说明 + 下一步动作 |
| 加载/错误 | `components/states.tsx` | 骨架屏、错误 + 重试、表单内联错误 |

---

## 7. 页面模式

| 页面 | 结构 |
|---|---|
| 首页 | 标题 + 诊断批注示例 + 机制三步 + 题库基线 |
| 登录 | 深色品牌区 + OTP 表单；左侧只放一句主张 |
| 校准 | 5 道题组 + 进度 + 提交；至少 3 题可提交 |
| 路径 | 目标选择 + 竖向知识线 + 右侧摘要 |
| 练习 | 答题纸 + 提交 + 解析 + 错题诊断入口 + 结果下方批注框 |
| 微课 | 进度条 + 内容块 + 上一块/下一块 + 完成门槛 + 课程目录 |
| 诊断 | 状态章 + 四列摘要 + 证据链 + 候选根因 + 补测 + 下一步 |
| 周报 | 指标条 + 薄弱知识点 + 趋势 + 继续学习 |

---

## 8. 状态

| 状态 | 表现 |
|---|---|
| Loading | 文案 + 骨架行；`aria-busy` / `aria-live` |
| Error | 错误信息 + 重试 + 可选动作；`role="alert"` |
| Empty | 一句结论 + 说明 + 下一步；不画插画 |
| Disabled | 透明度 0.45，保持可读标签 |
| Duplicate | 明确提示“已幂等返回原记录” |
| Correct / Wrong | 绿/红结果块 + 文字标签，不只靠颜色 |
| Insufficient evidence | 明确“不强行给根因”，给补测入口 |

---

## 9. 无障碍

- 所有表单有可见 `<label>`；错误 `role="alert"`。
- 选项使用原生 radio，键盘可操作。
- 导航 `aria-current="page"`；当前状态不只靠颜色。
- 焦点环：浅色页面深绿，深色侧栏纸白，2px offset。
- 触控目标 ≥ 44px；底栏 ≥ 52px。
- 对比度 ≥ 4.5:1；红色标签使用 `--red-ink`。
- `prefers-reduced-motion` 下关闭入场/骨架动画。
- 标题层级连续；必要处用 `sr-only` 补 h2。

---

## 10. Do / Don't

**Do**

- 用细线、方块、编号建立秩序。
- 让红色承担明确语义。
- 用等宽数字展示掌握度、分数、证据数。
- 给每个错误提供恢复动作。
- 打印时保留结论和证据，不保留按钮。

**Don't**

- 不要用大圆角卡片堆页面。
- 不要用渐变文字、玻璃拟态、彩色光晕。
- 不要用 emoji 当图标。
- 不要用红色大面积铺底。
- 不要把内部 ID 暴露给学生；找不到名称才回退。
- 不要用 0.3 冒充“无证据”的掌握度。

---

## 11. 维护

- 颜色、字体、间距只改 `globals.css` 的 `:root`，不要在页面里写死 hex。
- 新组件放 `apps/web/components/`，优先复用已有组件。
- 新增页面必须覆盖 390 / 768 / 1440 三档，并跑：

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
node scripts/visual-check.mjs
node scripts/a11y-check.mjs
```

- 设计令牌或组件规则变化时，同步更新本文。
