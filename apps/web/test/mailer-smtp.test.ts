import { createServer } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

type CapturedMail = {
  from: string;
  to: string[];
  raw: string;
};

type FakeSmtp = {
  port: number;
  messages: CapturedMail[];
  close: () => Promise<void>;
};

/**
 * 最小 SMTP 服务器，仅实现联调需要的命令：
 * EHLO/HELO、MAIL FROM、RCPT TO、DATA、RSET、QUIT。
 * 不校验认证与 TLS，用于验证 nodemailer 的真实 SMTP 会话与报文内容。
 */
function startFakeSmtp(): Promise<FakeSmtp> {
  const messages: CapturedMail[] = [];
  const server = createServer((socket) => {
    let buffer = "";
    let inData = false;
    let raw = "";
    let from = "";
    let to: string[] = [];

    socket.setEncoding("utf8");
    socket.write("220 fake-smtp ESMTP\r\n");

    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let index = buffer.indexOf("\r\n");
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);

        if (inData) {
          if (line === ".") {
            inData = false;
            messages.push({ from, to, raw });
            raw = "";
            from = "";
            to = [];
            socket.write("250 OK queued\r\n");
          } else {
            raw += `${line}\r\n`;
          }
        } else {
          const upper = line.toUpperCase();
          if (upper.startsWith("EHLO")) {
            socket.write("250-fake-smtp\r\n250 SIZE 10485760\r\n");
          } else if (upper.startsWith("HELO")) {
            socket.write("250 fake-smtp\r\n");
          } else if (upper.startsWith("MAIL FROM:")) {
            from = line.slice(10).trim();
            socket.write("250 OK\r\n");
          } else if (upper.startsWith("RCPT TO:")) {
            to.push(line.slice(8).trim());
            socket.write("250 OK\r\n");
          } else if (upper === "DATA") {
            inData = true;
            raw = "";
            socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
          } else if (upper === "RSET") {
            from = "";
            to = [];
            socket.write("250 OK\r\n");
          } else if (upper === "QUIT") {
            socket.write("221 Bye\r\n");
            socket.end();
          } else {
            socket.write("250 OK\r\n");
          }
        }

        index = buffer.indexOf("\r\n");
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("无法获取 fake SMTP 端口"));
        return;
      }
      resolve({
        port: address.port,
        messages,
        close: () =>
          new Promise<void>((done, fail) =>
            server.close((error) => (error ? fail(error) : done())),
          ),
      });
    });
  });
}

/** 按 MIME 分段解码 base64 / quoted-printable，便于断言中文正文与 URL 中的 = 号。 */
function decodeMessage(raw: string): string {
  const parts = raw.split(/\r\n--[^\r\n]+/);
  const decoded: string[] = [];
  for (const part of parts) {
    const headerEnd = part.indexOf("\r\n\r\n");
    const headers = headerEnd >= 0 ? part.slice(0, headerEnd).toLowerCase() : "";
    const body = headerEnd >= 0 ? part.slice(headerEnd + 4) : part;
    if (headers.includes("content-transfer-encoding: base64")) {
      decoded.push(Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8"));
    } else if (headers.includes("content-transfer-encoding: quoted-printable")) {
      decoded.push(decodeQuotedPrintable(body));
    } else {
      decoded.push(body);
    }
  }
  return decoded.join("\n");
}

function decodeQuotedPrintable(body: string): string {
  const cleaned = body.replace(/=\r\n/g, "");
  const bytes: number[] = [];
  for (let index = 0; index < cleaned.length; index += 1) {
    const char = cleaned[index]!;
    if (char === "=" && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(cleaned.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      bytes.push(char.charCodeAt(0) & 0xff);
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

const ENV_KEYS = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_FROM",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "MAIL_NOTIFICATIONS",
  "AUTH_OTP_SEND_MAIL",
] as const;

describe("邮件投递（R4-2 本地 SMTP 联调）", () => {
  let smtp: FakeSmtp;
  let saved: Record<string, string | undefined>;
  let mailer: typeof import("../lib/mailer");

  beforeAll(async () => {
    saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    smtp = await startFakeSmtp();
    process.env.SMTP_HOST = "127.0.0.1";
    process.env.SMTP_PORT = String(smtp.port);
    process.env.SMTP_FROM = "noreply@k12.test";
    process.env.MAIL_NOTIFICATIONS = "true";
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASSWORD;
    mailer = await import("../lib/mailer");
  });

  afterAll(async () => {
    await smtp?.close();
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("未配置 SMTP 时返回 SMTP_NOT_CONFIGURED，不抛错", async () => {
    const host = process.env.SMTP_HOST;
    delete process.env.SMTP_HOST;
    await expect(
      mailer.sendMail({ to: "nobody@k12.test", subject: "t", text: "t" }),
    ).resolves.toEqual({ delivered: false, reason: "SMTP_NOT_CONFIGURED" });
    process.env.SMTP_HOST = host;
  });

  it("OTP 邮件经真实 SMTP 会话到达，正文包含验证码", async () => {
    const result = await mailer.sendOtpMail({
      to: "student@k12.test",
      code: "654321",
      expiresInSeconds: 300,
    });

    expect(result).toEqual({ delivered: true });
    expect(smtp.messages).toHaveLength(1);
    const mail = smtp.messages[0]!;
    expect(mail.from).toContain("noreply@k12.test");
    expect(mail.to.join(" ")).toContain("student@k12.test");
    const decoded = decodeMessage(mail.raw);
    expect(decoded).toContain("654321");
    expect(decoded).toContain("5 分钟内有效");
  });

  it("家长邀请邮件经真实 SMTP 会话到达，正文包含邀请链接", async () => {
    const inviteUrl = "http://localhost:3000/guardian/accept?token=abc123";
    const result = await mailer.sendGuardianInviteMail({
      to: "guardian@k12.test",
      studentName: "小明",
      inviteUrl,
      expiresAt: "2026-12-01T00:00:00.000Z",
    });

    expect(result).toEqual({ delivered: true });
    expect(smtp.messages).toHaveLength(2);
    const decoded = decodeMessage(smtp.messages[1]!.raw);
    expect(decoded).toContain("guardian@k12.test");
    expect(decoded).toContain(inviteUrl);
    expect(decoded).toContain("2026-12-01T00:00:00.000Z");
  });

  it("非生产环境未显式开启时不投递", async () => {
    delete process.env.MAIL_NOTIFICATIONS;
    await expect(
      mailer.sendMail({ to: "nobody@k12.test", subject: "t", text: "t" }),
    ).resolves.toEqual({ delivered: false, reason: "MAIL_DISABLED" });
  });
});
