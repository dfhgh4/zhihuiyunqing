# 内容管理与版本规则（M2-1）

| 项目 | 内容 |
|---|---|
| 状态 | 已完成（2026-11-18） |
| 页面 | `/internal/content` |
| 服务 | `apps/web/lib/content-service.ts` |
| API | `/api/content`、`/api/content/[id]/*` |
| E2E | `scripts/content-e2e.mjs`（24 项断言） |

---

## 1. 状态机

```text
draft ──提交审核──► review ──审核通过──► review ──发布──► published
  ▲                    │                                   │
  │                    └──驳回/需要修改──► draft            │
  │                                                        │
  └────────────── 保存新版本（version+1）◄──────────────────┘
                                                           │
                                                     下架 ─► archived
```

规则：

1. 只有 `draft` 可以提交审核。
2. 审核通过后状态仍是 `review`，必须显式发布。
3. 发布要求**当前版本**存在 `approved` 审核记录。
4. 已发布内容再次修改时生成新版本，状态回到 `draft`；`published_version_id` 继续指向旧版本。
5. 下架只改状态，不删除版本；历史版本与审核记录保留。
6. `content_versions` 只允许 INSERT，不提供 UPDATE/DELETE。

---

## 2. API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/content` | 当前组织内容列表（最近 100 条）；`?status=draft\|review\|published\|archived` 过滤审核队列 |
| POST | `/api/content` | 创建内容与 v1 草稿 |
| GET | `/api/content/:id` | 详情：当前版本、全部版本、审核记录 |
| POST | `/api/content/:id/versions` | 保存新版本（version+1，回到 draft） |
| POST | `/api/content/:id/submit` | 提交当前版本审核 |
| POST | `/api/content/:id/review` | `approved` / `rejected` / `changes_requested` |
| POST | `/api/content/:id/publish` | 发布当前版本（需 approved） |
| POST | `/api/content/:id/archive` | 下架 |

请求体：

```json
// 创建
{
  "title": "有理数加法法则",
  "type": "micro_lesson",
  "description": "5 分钟微课",
  "visibility": "private",
  "source": "teacher",
  "license": "cn-math-taxonomy@402572c",
  "blocks": [{ "type": "text", "text": "..." }]
}

// 新版本
{ "blocks": [{ "type": "text", "text": "..." }] }

// 审核
{ "decision": "approved", "comment": "..." }
```

内容块类型：

- `text`：`{ "type": "text", "text": "..." }`
- `formula`：`{ "type": "formula", "latex": "..." }`
- `image`：`{ "type": "image", "assetId": "..." }` 或 `{ "type": "image", "url": "..." }`

### 2.1 来源与许可

- `source`：`teacher`（教师原创）、`ai`（AI 生成）、`upstream`（上游导入）、`openmaic`（互动课生成）。
- `license`：记录上游版本、许可或来源引用，最长 200 字符；不记录版权结论。
- 迁移 `infra/db/migrations/0005_content_source_values.sql` 扩展了原有来源约束。
- AI / OpenMAIC 内容必须先审核通过才能发布，`source` 不会绕过审核。

---

## 3. 权限

- 写操作要求 `owner / admin / content_editor`。
- 读取走 RLS：本机构员工可读草稿；学生只能读已发布版本。
- 审核记录只对内容角色可见。
- 跨机构读取返回 404。

---

## 4. 版本不可变

- 每个版本有 `content_hash`（SHA-256 of snapshot）。
- 修改内容只能新增版本，不能改旧版本快照。
- 已发布报告/路径引用 `published_version_id`，不随新版本变化。
- E2E 已验证：发布 v1 → 新建 v2 → v1 快照与 hash 不变。

---

## 5. 已知边界

- 当前正文以文本块为主；图片块只存引用，上传与转码在 M2-2/M2-4 接入。
- 单人可自审，但审核记录仍必须落库。
- 删除内容未开放；使用下架保留历史引用。

---

## 6. 微课联动

- `micro_lesson` / `interactive_lesson` 创建时同步生成 `lessons` 记录。
- 发布时把当前版本快照的 blocks 同步到 `lesson_blocks`；播放器只读已发布版本。
- 新版本发布会更新 lesson_blocks，旧版本进度仍通过 `content_version_id` 保留。
- 播放器与可信时长规则见 [LEARNING-SESSION.md](./LEARNING-SESSION.md)。
