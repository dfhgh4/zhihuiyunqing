import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { service: "k12-web" },
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "password",
      "code",
      "token",
      "email",
      "phone",
    ],
    censor: "[redacted]",
  },
});
