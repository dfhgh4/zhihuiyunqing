# 上游资产来源登记（ASSET-SOURCE-REGISTER）

| 项目 | 内容 |
|---|---|
| 用途 | 记录题库、知识点图谱、教材、互动内容与外部服务的来源、版本、许可与用途 |
| 依据 | [WORK-PLAN.md](./WORK-PLAN.md) A1、[DEVELOPMENT-PLAN.md](./DEVELOPMENT-PLAN.md) 关联仓库 |
| 更新日期 | 2026-11-22 |
| 原则 | 项目为个人自用，不考虑版权/商用许可限制；仍记录来源与版本，保证可追溯、可重建 |

> 本文件只登记来源，不作为使用限制。外部 URL 未记录的项以本机路径 + commit/版本为准，后续部署时补 URL。

## 1. 资产清单

| 资产 | 来源 | 版本/commit | 许可/授权 | 用途 | 证据 |
|---|---|---|---|---|---|
| 初中数学知识点图谱 | 本机 `E:\kecheng\cn-math-taxonomy` | `402572c24d6a95df355718b5f17fe56d4b4bdc0d` | CC-BY-NC-4.0（仅记录） | 870 个知识点、1,459 条先修边、3,621 道题；七上 61 KP / 102 边 / 266 题 | `packages/db/src/etl/taxonomy.ts`、`docs/reports/taxonomy-etl-report.json` |
| 全学科题库 v1.0 | 本机 `packages/db/data/question-bank-v1.0.xlsx` | v1.0；sha256 `d1c58ea52830afe913c56c3b11cbe7046b27c389ff4338fdce0d184c31d7ce39` | 工作簿标注“版权归属；许可说明”；原创·可商用 | 10 学科 5,000 题、485 知识点、5,000 条题目-知识点映射；判断/单选/多选/填空 | `packages/db/src/etl/question-bank.ts`、`docs/reports/question-bank-etl-report.json` |
| 教材 PDF 库 | 本机 `G:\K12电子教材\教材` | 2026-11-21 目录快照；2,011 份 PDF / 131.89 GB | 本地资料，仅记录来源 | 教材目录、章节结构、正文切片、知识点映射 | `docs/reports/textbook-catalog-report.json`、`docs/reports/textbook-content-report.json` |
| livebook 互动活页 | 本机 `E:\kecheng\livebook` | `src/content/books.json` sha256 `dcb9be8da76e9db474e27a8115c250ef2991ae7b2379fd06a8da834a4b314531`；commit unknown | CC-BY-NC-SA-4.0 | 物理/化学教材结构 130 个知识点；iframe 互动内容 | `packages/db/src/etl/livebook.ts`、`docs/reports/m5-livebook-etl-report.json` |
| OpenMAIC 互动课生成 | 本机 `E:\kecheng\OpenMAIC` | 1.5.0-rc.2；契约版本 `2026-11-01` | 上游项目自身许可；仅记录版本 | 互动课生成、素材上传、轮询、retry、产物转存 | `docs/OPENMAIC-CONTRACT.md`、`docs/reports/m3-3-real-openmaic.json` |
| DeepTutor AI 学习空间 | 本机 `E:\kecheng\DeepTutor` + `integrations/deeptutor` 补丁 | 上游源码安装；补丁版本随主仓库 | 上游项目自身许可；仅记录版本 | SSO、课程/题库/掌握度同步、学习事件双写、C 端权益、用户删除联动 | `docs/DEEPTUTOR-INTEGRATION.md`、`docs/reports/deeptutor-sync-e2e.json` |

## 2. 运行依赖（非内容资产）

| 依赖 | 版本/地址 | 用途 |
|---|---|---|
| PostgreSQL | 16 + pgvector；WSL `127.0.0.1:55432` | 主业务数据、RLS、向量检索 |
| OpenAI 兼容 AI 网关 | `AI_BASE_URL`；本机联调用火山方舟 Agent Plan `/api/plan/v3`、`ark-code-latest` | 诊断解释、后续微课生成 |
| S3/MinIO | `S3_*`；本机 s3rver 联调 | 素材、课堂文档、归档 |
| SMTP | `SMTP_*`；本机 MailHog | OTP、家长邀请、周报通知 |
| DeepTutor 后端/Web | `127.0.0.1:8010` / `127.0.0.1:3020` | C 端 AI 学习空间 |
| OpenMAIC | 本机 `127.0.0.1:3010`（联调） | 互动课生成 |

## 3. 缺口

- 各上游仓库的公开 URL 未登记；部署到新机器前需补齐，或直接复制本机目录。
- livebook commit 为 `unknown`，正式内容包到位后需记录 commit 与文件校验和。
- 教材 PDF 库的逐文件 sha256 尚未计算（当前目录报告 `hashing=false`）；正式 RAG 前需补。
- 非数学学科课标条目与教研签字尚未提供，见 [REMAINING-WORK-PLAN.md](./REMAINING-WORK-PLAN.md) R1-2、R2-6。
