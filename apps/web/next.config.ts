import type { NextConfig } from "next";

// 本地 Windows 构建默认不生成 standalone（复制 trace 时需要符号链接权限）；
// Docker/Linux 构建设置 NEXT_OUTPUT=standalone 再启用。
const nextConfig: NextConfig = {
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
};

export default nextConfig;
