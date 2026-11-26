/**
 * 运行时配置校验（A-01）。
 *
 * 生产环境启动时必须 fail fast：会话密钥缺失/使用默认值/熵不足，
 * 或开启 OTP dev code 却没有显式的不安全开关，都视为部署配置错误。
 * 本模块保持纯函数，构建期不读取数据库，可在 instrumentation 与单测中复用。
 */

export const DEV_SESSION_SECRET = "dev-only-change-me";
const MIN_SESSION_SECRET_LENGTH = 32;

export type RuntimeEnv = Record<string, string | undefined>;

export function isProductionRuntime(env: RuntimeEnv = process.env): boolean {
  return env.NODE_ENV === "production";
}

export function sessionSecretProblem(
  value: string | null | undefined,
): string | null {
  const secret = value?.trim();
  if (!secret) return "SESSION_SECRET 未配置";
  if (secret === DEV_SESSION_SECRET) return "SESSION_SECRET 仍为开发默认值";
  if (secret.length < MIN_SESSION_SECRET_LENGTH) {
    return `SESSION_SECRET 长度不足 ${MIN_SESSION_SECRET_LENGTH} 字符`;
  }
  if (new Set(secret).size < 10) return "SESSION_SECRET 熵过低";
  return null;
}

function secretErrorMessage(problem: string): string {
  return `[config] ${problem}。生产环境请生成高熵密钥，例如：openssl rand -base64 48`;
}

/** 生产环境返回密钥；开发环境允许默认值。配置非法时生产直接抛错。 */
export function resolveSessionSecret(env: RuntimeEnv = process.env): string {
  const value = env.SESSION_SECRET?.trim();
  const problem = sessionSecretProblem(value);
  if (!problem) return value!;
  if (isProductionRuntime(env)) throw new Error(secretErrorMessage(problem));
  return value && value.length > 0 ? value : DEV_SESSION_SECRET;
}

/**
 * OTP 开发验证码开关：
 * - 非生产环境默认开启（本地/测试需要拿到验证码）；
 * - 生产环境必须 AUTH_OTP_DEV_CODE=true 且额外显式设置
 *   AUTH_ALLOW_INSECURE_OTP_CODE=true（私有化离线部署专用）。
 */
export function otpDevCodeEnabled(env: RuntimeEnv = process.env): boolean {
  if (!isProductionRuntime(env)) return true;
  return (
    env.AUTH_OTP_DEV_CODE === "true" &&
    env.AUTH_ALLOW_INSECURE_OTP_CODE === "true"
  );
}

/** 生产启动守卫；开发/测试环境不校验。 */
export function assertProductionConfig(env: RuntimeEnv = process.env): void {
  if (!isProductionRuntime(env)) return;
  const problem = sessionSecretProblem(env.SESSION_SECRET);
  if (problem) throw new Error(secretErrorMessage(problem));
  if (
    env.AUTH_OTP_DEV_CODE === "true" &&
    env.AUTH_ALLOW_INSECURE_OTP_CODE !== "true"
  ) {
    throw new Error(
      "[config] 生产环境禁止 AUTH_OTP_DEV_CODE=true，除非同时显式设置 AUTH_ALLOW_INSECURE_OTP_CODE=true（仅限内网/单机离线部署）",
    );
  }
}
