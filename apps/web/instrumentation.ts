/**
 * 启动期校验：OpenMAIC 全局默认版本必须与契约版本一致。
 * 不一致时直接抛错，让进程启动失败，而不是运行到第一次生成才暴露。
 */
export async function register(): Promise<void> {
  const { assertOpenmaicUpstreamVersion } = await import("@k12/domain");
  assertOpenmaicUpstreamVersion();
}
