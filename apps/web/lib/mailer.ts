import nodemailer, { type Transporter } from "nodemailer";

type MailInput = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

type MailResult = {
  delivered: boolean;
  reason?: string;
};

let transporter: Transporter | null = null;

function smtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
}

/** 生产默认开启；开发/测试需显式 MAIL_NOTIFICATIONS=true 才尝试投递。 */
function mailEnabled(): boolean {
  return process.env.NODE_ENV === "production" || process.env.MAIL_NOTIFICATIONS === "true";
}

function getTransporter(): Transporter {
  if (transporter) return transporter;
  const port = Number(process.env.SMTP_PORT ?? 587);
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth:
      process.env.SMTP_USER && process.env.SMTP_PASSWORD
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
        : undefined,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  });
  return transporter;
}

/**
 * 发送邮件。未配置 SMTP 或发送失败时返回 delivered=false，由调用方决定降级。
 * 生产环境不得在响应中回显验证码；开发环境由 AUTH_OTP_DEV_CODE 控制。
 */
export async function sendMail(input: MailInput): Promise<MailResult> {
  if (!mailEnabled()) {
    return { delivered: false, reason: "MAIL_DISABLED" };
  }
  if (!smtpConfigured()) {
    return { delivered: false, reason: "SMTP_NOT_CONFIGURED" };
  }
  try {
    await getTransporter().sendMail({
      from: process.env.SMTP_FROM,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html,
    });
    return { delivered: true };
  } catch (error) {
    return {
      delivered: false,
      reason: error instanceof Error ? error.message.slice(0, 200) : "SMTP_SEND_FAILED",
    };
  }
}

export async function sendOtpMail(input: {
  to: string;
  code: string;
  expiresInSeconds: number;
}): Promise<MailResult> {
  const minutes = Math.max(1, Math.round(input.expiresInSeconds / 60));
  return sendMail({
    to: input.to,
    subject: "K12 登录验证码",
    text: `你的登录验证码是 ${input.code}，${minutes} 分钟内有效。请勿转发给他人。`,
    html: `<p>你的登录验证码是 <strong style="font-size:20px;letter-spacing:2px">${input.code}</strong></p><p>${minutes} 分钟内有效。请勿转发给他人。</p>`,
  });
}

export async function sendGuardianInviteMail(input: {
  to: string;
  studentName: string;
  inviteUrl: string;
  expiresAt: string;
}): Promise<MailResult> {
  return sendMail({
    to: input.to,
    subject: "K12 家长授权邀请",
    text: `你被邀请查看学生「${input.studentName}」的学习周报。请在 ${input.expiresAt} 前打开：${input.inviteUrl}`,
    html: `<p>你被邀请查看学生「${input.studentName}」的学习周报。</p><p>请在 ${input.expiresAt} 前打开：<a href="${input.inviteUrl}">${input.inviteUrl}</a></p>`,
  });
}
