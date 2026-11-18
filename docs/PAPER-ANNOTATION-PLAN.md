# 试卷批注 — 完整开发计划

| 项目 | 内容 |
|---|---|
| 定位 | K12 诊断学习产品的视觉语言与批注能力专项 |
| 关联文档 | [WORK-PLAN.md](./WORK-PLAN.md)、[DEVELOPMENT-PLAN.md](./DEVELOPMENT-PLAN.md) |
| 当前状态 | 视觉方向已落地；组件化、打印、无障碍与视觉回归待收尾 |
| 前提 | 个人自用、企业级实现；中文界面、移动端优先、离线友好 |

---

## 1. 目标与边界

### 1.1 “试卷批注”包含两条线

| 线 | 内容 | 状态 |
|---|---|---|
| A. 视觉语言 | 纸白、墨黑、朱红、练习册网格、批改痕迹、知识线、答题纸、诊断报告 | 已落地 |
| B. 交互式批注 | 学生/教师对题目或作答添加文字批注、保存、回放、打印 | 可选，未开始 |

本计划默认先完成 A 的工程收尾；B 作为下一阶段扩展，不阻塞当前诊断闭环。

### 1.2 设计承诺

- 像一份高质量的数学练习册和批改报告，而不是通用 SaaS 卡片。
- 红色只用于错误、目标、关键动作；不滥用为装饰。
- 纸白背景 + 细网格只做低对比纹理，不干扰阅读。
- 所有数字使用等宽数字（`font-variant-numeric: tabular-nums`）。
- 移动端不是桌面缩小版：底部导航、粘性操作区、单列路径。
- 无图片依赖、无外部字体，离线可用。

### 1.3 不在本专项范围

- 自由手绘画布、笔迹识别、PDF 手写签名。
- 教师端批量批注（M3 之后）。
- 暗色模式（当前纸白世界不默认暗色；如需要单独 ADR）。
- 真正的打印排版引擎（先做浏览器打印 CSS）。

---

## 2. 当前基线

### 2.1 已实现

| 项 | 证据 |
|---|---|
| 设计令牌与全局样式 | `apps/web/app/globals.css` |
| 应用外壳（桌面侧栏 / 移动底栏） | `apps/web/components/app-shell.tsx` |
| SVG 图标系统 | `apps/web/components/icons.tsx` |
| 首页诊断批注示例 | `apps/web/app/page.tsx` |
| 登录、校准、路径、练习、诊断、周报 | `apps/web/app/**/page.tsx` |
| 路径节点名称、诊断证据链、候选根因名称 | `apps/web/lib/path-service.ts`、`diagnosis-service.ts`、相关 API |
| favicon | `apps/web/app/icon.svg` |
| 视觉检查脚本 | `scripts/visual-check.mjs` |
| 桌面/移动截图 | `.impeccable/review/`（已加入 `.gitignore`） |
| PA-2 题目组件抽取 | `apps/web/components/question-block.tsx`、`question-sheet.tsx`；已用于校准、练习、诊断补测 |
| PA-3 状态/证据/候选组件 | `status-stamp.tsx`、`evidence-row.tsx`、`candidate-row.tsx`；诊断页已复用 |
| PA-4 数据/掌握度/空态组件 | `data-row.tsx`、`mastery-bar.tsx`、`empty-state.tsx`；路径、周报、练习已复用 |
| PA-5 状态统一 | `states.tsx`：`LoadingState`、`ErrorState`、`InlineError`；校准、练习、路径、诊断、周报、登录已接入 |
| PA-6 打印报告 | 诊断页“打印报告”、`@media print`；打印版隐藏导航/按钮/补测，保留摘要、证据链、候选根因、页脚 |
| PA-1 设计令牌文档 | `docs/DESIGN.md`：颜色、字体、间距、组件、状态、打印、无障碍规则 |
| PA-7 无障碍审计 | `scripts/a11y-check.mjs` + `@axe-core/playwright`；8 个页面 0 serious 违规 |
| PA-8 键盘/减少动效 | 焦点环 2px 可见；`prefers-reduced-motion` 动画时长 ≤ 0.01s |
| PA-9 768px 断点 | `scripts/visual-check.mjs` 覆盖 390 / 768 / 1440；0 溢出 |
| PA-10 内联样式清理 | `Brand`、`PageActions` 已抽取；仅保留掌握度动态宽度内联样式 |

### 2.2 已验证

- `pnpm typecheck`、`pnpm lint`、`pnpm test`（26 个测试）、`pnpm build` 全部通过。
- Playwright + Edge 在 1440×1000 与 390×844 下检查全部页面：0 控制台错误、0 横向溢出。
- 诊断 → 补测 → 路径 → 周报真实 API 链路可用。

### 2.3 未完成

- 交互式批注没有数据模型和接口（PB 线，可选）。
- 自由手绘、PDF 手写签名、教师批量批注不在当前范围。

---

## 3. 设计规范

### 3.1 颜色

| Token | 值 | 用途 |
|---|---|---|
| `--paper` | `#f1f0ea` | 页面底色 |
| `--sheet` | `#fbfaf6` | 答题纸/报告纸 |
| `--ink` | `#161c18` | 主文字、侧栏 |
| `--ink-2` | `#3b4740` | 正文 |
| `--ink-3` | `#5d6861` | 辅助文字 |
| `--line` / `--line-strong` | `#d6d8d0` / `#b8bdb4` | 分隔线、边框 |
| `--red` | `#c23b22` | 错误、目标、关键动作 |
| `--green` | `#1f6b4a` | 正确、已掌握 |
| `--amber` | `#8a5a00` | 警告/待确认 |

规则：

- 红色不用于大面积背景；只做标记、印章、按钮和关键数字。
- 正文对比度 ≥ 4.5:1；辅助文字 ≥ 4.5:1。
- 图表/掌握度不能只靠颜色表达，必须同时有数字或标签。

### 3.2 字体与排版

- UI 字体：`PingFang SC`、`Microsoft YaHei`、`Noto Sans SC`、system-ui。
- 数字：`font-variant-numeric: tabular-nums`，不引入外部字体。
- H1：`clamp(2rem, 4.6vw, 3.4rem)`，字重 650，字距 `-0.035em`。
- H2：`clamp(1.35rem, 2.4vw, 1.75rem)`。
- 正文 16px，行高 1.75；正文宽度 ≤ 68ch。
- 页面标题不加 kicker/eyebrow；标题自己承担层级。

### 3.3 布局与网格

- 桌面：224px 深色侧栏 + 主内容 `min(1120px, 100%)`。
- 移动：顶部品牌栏 + 固定底部导航（3 项，≥52px 高，含 safe-area）。
- 纸张网格 28px；局部卡片可用 24px。
- 页面底部预留 96px，避免底部导航遮挡内容。
- 断点：960px（侧栏 → 底栏）、560px（指标/摘要单列）。

### 3.4 组件语言

| 组件 | 视觉规则 |
|---|---|
| 按钮 | 方角 3px，最小 44px；主按钮墨黑，危险/诊断朱红，次按钮描边 |
| 输入 | 白底、1px 边、聚焦绿色环 |
| 题号 | 方块编号，等宽数字 |
| 选项 | 整行可点，1px 边，选中红点 |
| 状态章 | 1.5px 红/绿边框，轻微旋转 -1.5°，只用于结论 |
| 证据行 | 左侧 22px 方框 + 对/错标记 + 角色 + 日期 |
| 路径 | 竖线 + 方块节点；目标节点红底白字 |
| 掌握度 | 5px 横条 + 数字；低分红色，其余绿色 |
| 空态 | 不画插画；一句结论 + 一个下一步动作 |

### 3.5 动效

- 只保留一个入场动效：页面内容 `translateY(8px)` + opacity，380ms。
- 悬停/聚焦 160ms；按钮按下 1px 位移。
- `prefers-reduced-motion: reduce` 下全部关闭。
- 不新增滚动视差、浮动、渐变文字。

### 3.6 文案

- 控件名就是动作：“提交答案”“生成路径”“提交补测并重新评估”。
- 错误说清问题和恢复方式；不把内部 ID 暴露给学生。
- 诊断必须区分“已定位”“证据不足”“需要复核”“本题正确”。
- 不承诺“精确根因”；使用“根因候选”“证据等级”。

---

## 4. 页面与组件清单

### 4.1 页面

| 页面 | 关键结构 | 当前状态 |
|---|---|---|
| `/` 首页 | Hero + 诊断批注示例 + 机制 + 题库基线 | 已完成 |
| `/login` | 深色品牌区 + OTP 表单 | 已完成 |
| `/onboarding` | 校准题组 + 进度 + 提交 | 已完成 |
| `/path` | 目标选择 + 知识线 + 摘要 | 已完成 |
| `/practice/[kpId]` | 答题纸 + 提交 + 解析 + 诊断入口 | 已完成 |
| `/diagnosis/[id]` | 状态章 + 摘要 + 证据链 + 候选根因 + 补测 + 下一步 | 已完成 |
| `/report` | 指标条 + 薄弱点 + 趋势 | 已完成 |

### 4.2 待抽取组件

| 组件 | 替换位置 | 目标 |
|---|---|---|
| `QuestionBlock` | onboarding / practice / diagnosis 补测 | 统一题号、题干、选项、输入、提交状态 |
| `QuestionSheet` | 同上 | 统一纸张容器与分隔线 |
| `MasteryBar` | path / report | 统一 5px 条、低分红/其余绿、数字格式 |
| `StatusStamp` | diagnosis | 统一状态文案与颜色 |
| `EvidenceRow` | diagnosis | 统一对/错标记、角色、日期 |
| `CandidateRow` | diagnosis | 统一排名、名称、深度/证据、排序分 |
| `DataRow` | path / report | 统一 label/value 行 |
| `EmptyState` | path / practice / report | 统一结论 + 下一步动作 |
| `Brand` | app-shell / login | 去掉重复品牌标记 |
| `PageActions` | 多页 | 统一按钮组间距与移动端换行 |

验收：抽取后页面截图与当前基线一致；`pnpm typecheck`、`pnpm lint`、`pnpm build` 通过。

---

## 5. 技术实现

### 5.1 前端

- Next.js 15 App Router + React 19；继续使用现有 CSS 变量体系，不引入第二套样式系统。
- 组件放在 `apps/web/components/`，页面只保留数据编排。
- 所有交互组件使用客户端组件；静态页面尽量保持服务端渲染。
- 图标统一走 `components/icons.tsx`，不引入 emoji 或第三方图标包。
- 字体只用系统字体栈，避免网络字体和 FOUT。

### 5.2 数据与接口

已完成的支撑接口：

- `GET /api/knowledge-points?ids=`：按 ID 批量取知识点名称。
- `GET /api/diagnoses/:id`：返回 `targetKpName`、`rootKpName`、`evidenceLinks`、`candidates`。
- `GET /api/diagnoses/:id/probe-questions`：返回补测题的 `kpName`。
- `GET /api/learning-path` / `POST /api/learning-path`：返回 `names`，节点直接显示名称。

约束：

- 前端不展示 `cnm_` 内部 ID；找不到名称时才回退到 ID，并记录数据质量问题。
- 证据链只展示当前用户可访问的诊断；继续走 RLS。
- 不在前端计算排序分或掌握度；只展示后端结果。

### 5.3 打印/导出（P0）

- 新增 `@media print`：
  - 隐藏侧栏、底部导航、按钮、补测操作。
  - 诊断报告 A4 单页优先；证据链和候选根因分页可控。
  - 纸张背景改为白色，网格关闭，朱红保留。
- 诊断页增加“打印报告”按钮：`window.print()`。
- 练习页增加“打印题目”按钮（可选）。
- 验收：Chrome/Edge 打印预览无导航、无按钮、无截断；A4 可读。

### 5.4 无障碍（P0）

- 所有表单有可见 `<label>`；错误用 `role="alert"` 或不抢焦点的方式播报。
- 题目选项使用原生 `radio`，键盘可操作。
- 底栏/侧栏 `aria-current="page"`；当前导航有文字状态，不只靠颜色。
- 状态章提供文本，不仅靠红色。
- 焦点环在深色侧栏使用纸白，在浅色页面使用深绿。
- 打印/导出按钮有明确标签，不用图标单独承担。
- 验收：键盘可完成登录 → 校准 → 练习 → 诊断；无焦点陷阱；对比度 ≥ 4.5:1。

### 5.5 视觉回归（P0）

- 基于 `scripts/visual-check.mjs` 扩展：
  - 1440×1000、768×1024、390×844 三档。
  - 首页、登录、校准、路径、练习、诊断、周报。
  - 输出到 `.impeccable/review/`，作为本地基线。
- 验收：无横向溢出、无控制台错误；与基线对比无未解释差异。

---

### 5.6 批注数据模型（已决策）

已通过 [ADR 0001](./adr/0001-annotation-storage.md) 决定：批注使用独立表 `attempt_annotations`，不使用 `attempts.client_meta`。

- 字段：`id`、`org_id`、`user_id`、`attempt_id`、`body`、`visibility`、`created_at`、`updated_at`、`deleted_at`。
- `visibility` 默认 `private`，预留 `guardian` / `teacher`。
- 软删除；`attempts` 保持不可变。
- 独立 RLS：本人读写自己的批注；非 private 批注允许可访问该学生的角色读取；机构管理员可读。
- 实现时会新增第 60 张表，并同步 Gate 0 表数、RLS 数、策略数断言。

---

## 6. 任务分解

### P0 — 视觉系统收尾（已完成）

- **PA-1**：设计令牌与组件规则写入 `docs/DESIGN.md`。
- **PA-2**：`QuestionBlock` / `QuestionSheet` 已抽取，校准、练习、诊断补测三处复用。
- **PA-3**：`StatusStamp`、`EvidenceRow`、`CandidateRow` 已抽取，诊断页复用。
- **PA-4**：`DataRow`、`MasteryBar` / `WeakBar`、`EmptyState` 已抽取，路径、周报、练习复用。
- **PA-5**：`LoadingState`、`ErrorState`、`InlineError` 已抽取；校准、练习、路径、诊断、周报、登录接入统一加载/错误/空态；Playwright 已验证骨架屏与模拟 500 错误态。
- **PA-6**：诊断页增加“打印报告”；`@media print` 隐藏侧栏、底栏、按钮、补测区，保留摘要、证据链、候选根因、下一步文本与打印页脚。Playwright 已生成打印截图和 A4 PDF。
- **PA-7**：`@axe-core/playwright` 审计 8 个页面/状态，0 critical / 0 serious；报告写入 `a11y-report.json`。
- **PA-8**：键盘焦点环 2px 可见；`prefers-reduced-motion` 下动画时长 ≤ 0.01s。
- **PA-9**：视觉检查覆盖 390 / 768 / 1440，0 横向溢出；平板截图已生成。
- **PA-10**：`Brand`、`PageActions` 已抽取；仅保留掌握度动态宽度的必要内联样式。

### P1 — 交互式批注（可选，M1 验收后）

| 编号 | 任务 | 交付物 | 验收 |
|---|---|---|---|
| PB-1 | 批注数据模型 | 独立表 `attempt_annotations`；迁移、Drizzle、RLS | 有 ADR；60 表基线、RLS 通过 |
| PB-2 | 批注 API | `GET/POST /api/attempts/:id/annotations`、`PATCH/DELETE /api/annotations/:id` | 幂等、RLS、越权 404；已通过 E2E |
| PB-3 | 题目批注 UI | `AnnotationBox` 接入练习结果区；可见范围与编辑/删除 | 保存/编辑/删除；刷新后诊断页仍可见 |
| PB-4 | 诊断报告批注展示 | 证据链 `EvidenceRow` 展示 `.annotation-note` | 批注不改变规则结论 |
| PB-5 | 打印包含批注 | `@media print` 下批注黑字白底、`break-inside: avoid` | A4 PDF 与打印截图已生成 |
| PB-6 | E2E | `scripts/annotation-e2e.mjs`（23 项断言） | 保存/编辑/删除、诊断可见、跨用户 404、幂等 |

> PB 线只做“文字批注”，不做自由手绘。教师批量批注放到 M3。

**已实现补充（PB-2 ~ PB-6）**

- 服务层：`apps/web/lib/annotation-service.ts`，统一可见性校验、正文 trim/长度校验与幂等写入。
- API：`POST` 支持 `clientAnnotationId` 幂等；`PATCH` 仅作者可改；`DELETE` 为软删除（`deleted_at`）。
- 越权：跨用户/跨机构访问 attempt 或批注一律返回 404，不泄露存在性。
- RLS 注意：`attempt_annotations` 的 SELECT 策略**不能**包含 `deleted_at IS NULL`。PostgreSQL 在 UPDATE 时会把 SELECT 策略应用到新行，否则软删除本身会触发 42501；已删除批注由查询层统一过滤。
- E2E：`node scripts/annotation-e2e.mjs`，产出 `.impeccable/review/annotation-{practice,diagnosis,print}.png`、`annotation-diagnosis.pdf` 与 `annotation-e2e.json`。

### P2 — 扩展（M3 之后）

- 教师对班级共性错题批量批注。
- 诊断报告导出 PDF/图片。
- 批注模板（“审题”“符号”“计算”“检验”）。
- 批注统计：高频错误标记进入班级热力图。

---

## 7. 测试与验收

### 7.1 命令

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
node scripts/visual-check.mjs
node scripts/a11y-check.mjs
pnpm e2e:annotation
```

### 7.2 视觉验收

- 三档宽度：390、768、1440。
- 七个页面：首页、登录、校准、路径、练习、诊断、周报。
- 检查项：标题换行、按钮宽度、表格/摘要换行、底部导航遮挡、横向滚动、焦点环、空态。
- 证据：`.impeccable/review/` 截图 + 0 控制台错误 + 0 溢出。

### 7.3 无障碍验收

- 键盘走通：登录 → 校准 → 路径 → 练习 → 诊断 → 周报。
- 所有按钮/链接有可读名称；图标按钮有 `aria-label`。
- 颜色对比：正文、辅助文字、红/绿状态文字均 ≥ 4.5:1。
- `prefers-reduced-motion` 下无入场动画。

### 7.4 打印验收

- 诊断报告 A4 打印预览：无侧栏、无底栏、无按钮、无背景网格。
- 证据链、候选根因、补测题不被截断；分页合理。
- 朱红/绿色在黑白打印下仍有文字标签区分。

---

## 8. 风险与决策

| 风险 | 影响 | 应对 |
|---|---|---|
| 纸白 + 网格过度使用，阅读疲劳 | 中 | 网格只做低对比底纹；正文区用纯纸张色 |
| 红色过多，显得 punitive | 中 | 红色只标错误/目标/关键动作；正确用绿色 |
| 打印 CSS 与屏幕样式冲突 | 中 | 独立 `@media print`；打印前隐藏交互组件 |
| 组件抽取造成视觉回归 | 中 | 先截图基线，再抽取；每步跑 visual-check |
| 交互式批注范围膨胀 | 高 | 只做文字批注；手绘/PDF 手写不进当前范围 |
| 中文字体在不同系统差异 | 低 | 系统字体栈；不依赖外部字体 |
| 内部 ID 泄漏到界面 | 中 | 所有展示走名称接口；找不到名称记录数据质量问题 |

### 待决策

1. 交互式批注存储：**已决策为独立表 `attempt_annotations`**，见 [ADR 0001](./adr/0001-annotation-storage.md)；`attempts.client_meta` 继续只存设备/来源元数据。
2. 打印入口：只做诊断报告，还是练习页也做？默认先做诊断报告。
3. 是否引入 `@axe-core/playwright`：已引入并纳入 `scripts/a11y-check.mjs`。
4. 是否做暗色模式：默认不做，保持纸白世界一致性。

---

## 9. 完成定义（DoD）

一个任务完成必须同时满足：

1. 页面在 390/768/1440 三档渲染通过，无溢出、无遮挡。
2. `pnpm typecheck`、`pnpm lint`、`pnpm build` 通过。
3. 相关交互有 Playwright 或手工验收证据。
4. 无障碍：键盘可达、焦点可见、对比度达标。
5. 打印相关任务：A4 预览通过。
6. 截图和验证结果写入 `.impeccable/review/` 或任务记录。

---

## 10. 建议执行顺序

```text
P0 已完成：设计令牌 → 组件抽取 → 状态统一 → 打印 → 无障碍/键盘 → 三档截图 → 内联清理
  → PB 线（可选）
```

P0 已全部完成。下一步只剩 **PB 交互式文字批注**（可选）：按 ADR 0001 使用独立表 `attempt_annotations`，实现迁移、RLS、API、题目批注 UI、诊断报告展示、打印和 E2E。手绘、PDF 手写签名和教师批量批注仍在范围外。
