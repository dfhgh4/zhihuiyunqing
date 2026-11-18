# 微课播放器与可信学习时长（M2-2）

| 项目 | 内容 |
|---|---|
| 状态 | 已完成（2026-11-18） |
| 页面 | `/learn/[lessonId]` |
| 服务 | `apps/web/lib/lesson-service.ts` |
| 领域规则 | `packages/domain/src/learning.ts` |
| API | `GET /api/lessons/[id]`、`POST /api/lessons/[id]/sessions`、`POST /api/learning-sessions/[id]/events` |
| 数据表 | `lessons`、`lesson_blocks`、`lesson_progress`、`learning_sessions` |
| E2E | `scripts/lesson-e2e.mjs`（22 项断言） |

---

## 1. 内容到微课的映射

- 内容类型为 `micro_lesson` / `interactive_lesson` 时，创建内容会同步创建一条 `lessons`（1:1 `content_item_id`）。
- 只有**已发布版本**才能播放；发布时把该版本快照的 blocks 同步到 `lesson_blocks`。
- `learning_sessions.content_version_id` 与 `lesson_progress.content_version_id` 都指向当时发布版本。
- 新版本发布后，旧版本进度仍然保留，不会把旧报告的引用改成新版本。
- 已下架或未发布内容：`GET /api/lessons/:id` 返回 404。

---

## 2. 学习会话生命周期

```text
POST /api/lessons/:id/sessions
  → 关闭同用户同微课的旧 active 会话
  → 生成 32 字节一次性 clientToken，只存 SHA-256
  → 返回 sessionId + token + 心跳间隔 + 完成门槛

事件 lesson.started → lesson.progress / lesson.heartbeat → lesson.completed
                                                  ↘ 空闲 120s 或完成后拒绝
```

规则：

1. 一个用户同一微课只保留一个 `active` 会话。
2. `clientToken` 只返回一次，服务端只保存 hash；每次事件校验。
3. `seq` 必须严格递增；重复或乱序返回 409。
4. 非暂停状态空闲超过 120 秒，下一次事件返回 409，需要重新开始。
5. 会话状态：`active` / `completed` / `expired`。

---

## 3. 事件协议

```json
{
  "token": "一次性客户端令牌",
  "seq": 3,
  "type": "lesson.progress",
  "visible": true,
  "blockIndex": 2
}
```

| 字段 | 说明 |
|---|---|
| `type` | `lesson.started` / `lesson.progress` / `lesson.heartbeat` / `lesson.completed` |
| `visible` | 仅 heartbeat 使用；`false` 表示页面隐藏/后台 |
| `blockIndex` | progress / completed 必填；服务端裁剪到 `[0, 总块数-1]` |
| 其它字段 | 一律忽略；**客户端 `activeSeconds` / `durationMs` 不参与计时** |

服务端响应：

```json
{
  "session": { "status": "active", "activeSeconds": 16, "lastSeq": 9, "paused": false },
  "progress": { "progress": 99.99, "lastPosition": 2, "completedAt": null },
  "completion": { "ok": false, "requiredLastPosition": 2, "minActiveSeconds": 15 }
}
```

完成条件不满足时返回 HTTP 409，但会话、有效时长和进度仍然落库（客户端可以继续学习后重试）。

---

## 4. 可信时长规则

服务端只用**自己的时钟**计算两次事件之间的间隔：

```text
credit = min(floor((now - lastEventAt) / 1000), 12)
```

- 单次事件最多计入 12 秒，断连或后台标签页不会一次补记大段时间。
- 时钟回拨（now < lastEventAt）计入 0。
- 页面隐藏：客户端发送 `visible=false`，服务端记入隐藏前的有效时间并写入 `paused_at`。
- 恢复可见：第一条事件计入 0，隐藏期间不补记。
- 暂停期间允许长时间停留；恢复后从 0 继续累计。

完成门槛：

```text
requiredLastPosition = 总块数 - 1
minActiveSeconds     = max(10, min(60, 总块数 × 5))
```

必须同时满足“读到最后一块”和“服务端累计时长达到门槛”，才写入 100% 与 `completed_at`。

---

## 5. 进度规则

- 进度只由服务端根据 `lastPosition` 计算：`(lastPosition + 1) / 总块数 × 100`。
- 完成前最高 99.99；只有完成事件通过校验才写 100。
- `lesson_progress` 按 `(org, user, lesson, version)` 唯一；只增不减。
- 客户端上报的百分比一律忽略。

---

## 6. 权限

- `lessons` / `lesson_blocks`：只有内容对当前 org 可见时才能读取；未发布内容对学生不可见。
- `learning_sessions`：仅本人可读写，教师/管理员也不能读原始会话。
- `lesson_progress`：本人、家长、任教教师/管理员可读；写仅本人。
- 跨用户读取微课、创建会话、访问会话均返回 404。

---

## 7. 播放器交互

- 进入页面自动创建会话并发送 `lesson.started`。
- 可见时每 10 秒发送心跳；切后台发送 `visible=false`，返回时发送 `visible=true`。
- 上一块/下一块、目录跳转都会发送 `lesson.progress`。
- 最后一块显示“完成学习”；时间不足时提示还差多少秒。
- 已完成内容再次打开不新建会话，只展示进度与目录。

---

## 8. 验证

```bash
pnpm test           # 7 个新增可信时长/进度单测
pnpm e2e:lesson     # 22 项：伪造时长、后台暂停、重放、完成门槛、跨用户、播放器
```

E2E 证据：`.impeccable/review/lesson-e2e.json`、`lesson-player.png`、`lesson-player-completed.png`。

---

## 9. 已知边界

- 当前播放器为文本/公式/图片块，不含视频与音频流；`lesson_blocks` 已预留 video/audio 类型。
- OpenMAIC 互动课仍走独立 iframe 与 postMessage 协议（12.8），不复用本 HTTP 事件端点。
- 学习时长报表尚未聚合到周报；M2-3 家长周报会读取 `learning_sessions.active_seconds` 聚合。
