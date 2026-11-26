/**
 * 启动期校验：OpenMAIC 全局默认版本必须与契约版本一致。
 * 不一致时直接抛错，让进程启动失败，而不是运行到第一次生成才暴露。
 */
export async function register(): Promise<void> {
  // next build 也会加载 instrumentation；构建期不校验运行时秘密。
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const { assertProductionConfig } = await import("./lib/runtime-config");
  assertProductionConfig();

  const { assertOpenmaicUpstreamVersion } = await import("@k12/domain");
  assertOpenmaicUpstreamVersion();
}
