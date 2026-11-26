type SmsResult = {
  delivered: boolean;
  reason?: string;
};

/**
 * 短信验证码发送：通过可配置 webhook 对接实际短信服务商。
 * 未配置或失败时返回 delivered=false，由调用方按环境决定降级或报错。
 */
export async function sendOtpSms(input: {
  to: string;
  code: string;
  expiresInSeconds: number;
}): Promise<SmsResult> {
  const url = process.env.SMS_WEBHOOK_URL?.trim() ?? "";
  if (!url) {
    return { delivered: false, reason: "SMS_NOT_CONFIGURED" };
  }

  const token = process.env.SMS_WEBHOOK_TOKEN?.trim() ?? "";
  const timeoutMs = Number(process.env.SMS_TIMEOUT_MS ?? 8000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        to: input.to,
        template: "otp_login",
        code: input.code,
        expiresInSeconds: input.expiresInSeconds,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { delivered: false, reason: `SMS_HTTP_${response.status}` };
    }
    return { delivered: true };
  } catch (error) {
    return {
      delivered: false,
      reason:
        error instanceof Error ? error.message.slice(0, 200) : "SMS_SEND_FAILED",
    };
  } finally {
    clearTimeout(timer);
  }
}
