export type LessonEventType =
  | "lesson.started"
  | "lesson.progress"
  | "lesson.heartbeat"
  | "lesson.completed";

/** 客户端建议心跳间隔；服务端只按自己的时钟记账。 */
export const HEARTBEAT_INTERVAL_MS = 10_000;

/** 单次事件最多计入的可信秒数，防止断连/后台标签页补记大段时间。 */
export const MAX_CREDIT_SECONDS = 12;

/** 超过该空闲时间后，会话在下一次事件时判定为 expired。 */
export const SESSION_IDLE_TIMEOUT_MS = 120_000;

/** 完成前进度上限；只有服务端校验通过后才写入 100。 */
export const MAX_PROGRESS_BEFORE_COMPLETE = 99.99;

/**
 * 计算两个服务端时间点之间可计入的秒数。
 * - 时钟回拨（to < from）返回 0。
 * - 单次最多 maxCreditSeconds 秒。
 */
export function computeCreditSeconds(input: {
  fromMs: number;
  toMs: number;
  maxCreditSeconds?: number;
}): number {
  const max = Math.max(0, input.maxCreditSeconds ?? MAX_CREDIT_SECONDS);
  const elapsed = input.toMs - input.fromMs;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 0;
  return Math.min(Math.floor(elapsed / 1000), max);
}

/**
 * 进度只与“已读到的最大块序号”有关，客户端上报的百分比不参与计算。
 */
export function computeProgressPercent(input: {
  totalBlocks: number;
  lastPosition: number;
  completed: boolean;
}): number {
  if (input.completed) return 100;
  if (input.totalBlocks <= 0) return 0;
  const position = Math.max(
    0,
    Math.min(input.lastPosition, input.totalBlocks - 1),
  );
  const raw = ((position + 1) / input.totalBlocks) * 100;
  return Math.min(MAX_PROGRESS_BEFORE_COMPLETE, Math.round(raw * 100) / 100);
}

/** 完成门槛：读到最后一块 + 最低有效时长（10–60 秒）。 */
export function completionRequirements(totalBlocks: number): {
  requiredLastPosition: number;
  minActiveSeconds: number;
} {
  const blocks = Math.max(0, totalBlocks);
  return {
    requiredLastPosition: Math.max(0, blocks - 1),
    minActiveSeconds: Math.max(10, Math.min(60, blocks * 5)),
  };
}

export function isCompletionSatisfied(input: {
  totalBlocks: number;
  lastPosition: number;
  activeSeconds: number;
}): {
  ok: boolean;
  requiredLastPosition: number;
  minActiveSeconds: number;
} {
  const requirements = completionRequirements(input.totalBlocks);
  return {
    ok:
      input.lastPosition >= requirements.requiredLastPosition &&
      input.activeSeconds >= requirements.minActiveSeconds,
    ...requirements,
  };
}

/** 进度位置只增不减；越界时夹到 [0, totalBlocks-1]。 */
export function nextLastPosition(input: {
  current: number | null;
  incoming: number;
  totalBlocks: number;
}): number {
  const max = Math.max(0, input.totalBlocks - 1);
  const incoming = Math.max(0, Math.min(Math.trunc(input.incoming), max));
  return Math.max(input.current ?? 0, incoming);
}
