import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import type { NextConfig } from "next";

// next dev/start 的 cwd 是 apps/web；仓库级 .env 不会被 Next 自动加载。
// 这里补齐根目录 .env（已存在的进程环境变量优先），保证私有化部署只维护一份配置。
function loadRootEnv(): void {
  const file = [
    path.resolve(__dirname, "../../.env"),
    path.resolve(__dirname, ".env"),
  ].find((candidate) => existsSync(candidate));
  if (!file) return;

  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    const key = match[1];
    const value = match[2];
    if (!key || value === undefined) continue;
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadRootEnv();

/** 允许被嵌入的互动内容来源；未配置时保留本地默认端口。 */
function frameSources(): string[] {
  const configured = [
    process.env.NEXT_PUBLIC_LIVEBOOK_ORIGIN,
    process.env.NEXT_PUBLIC_OPENMAIC_ORIGIN,
    process.env.NEXT_PUBLIC_DEEPTUTOR_ORIGIN,
  ]
    .filter(Boolean)
    .flatMap((value) => value!.split(","))
    .map((item) => item.trim())
    .filter(Boolean);
  const defaults = [
    "http://127.0.0.1:4020",
    "http://localhost:4020",
    "http://127.0.0.1:3010",
    "http://localhost:3010",
    "http://127.0.0.1:3020",
    "http://localhost:3020",
  ];
  const valid = [...configured, ...defaults].filter((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  });
  return [...new Set(valid)];
}

function contentSecurityPolicy(): string {
  const dev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "media-src 'self' blob: data:",
    `frame-src 'self' ${frameSources().join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

// 本地 Windows 构建默认不生成 standalone（复制 trace 时需要符号链接权限）；
// Docker/Linux 构建设置 NEXT_OUTPUT=standalone 再启用。
const nextConfig: NextConfig = {
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  transpilePackages: ["@k12/db", "@k12/domain"],
  serverExternalPackages: ["pino", "postgres"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy() },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default nextConfig;
