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

// 本地 Windows 构建默认不生成 standalone（复制 trace 时需要符号链接权限）；
// Docker/Linux 构建设置 NEXT_OUTPUT=standalone 再启用。
const nextConfig: NextConfig = {
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  transpilePackages: ["@k12/db", "@k12/domain"],
  serverExternalPackages: ["pino", "postgres"],
};

export default nextConfig;
