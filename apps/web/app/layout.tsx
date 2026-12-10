import type { Metadata } from "next";
import type { ReactNode } from "react";

import { PortalShell } from "@/components/portal-shell";

import "./globals.css";
import "katex/dist/katex.min.css";

export const metadata: Metadata = {
  title: "K12 诊断引擎 · 学习成长平台",
  description:
    "面向学员、家长、教师与机构的 K12 学习诊断平台：先判分，再沿先修链定位缺口。",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <PortalShell>{children}</PortalShell>
      </body>
    </html>
  );
}
