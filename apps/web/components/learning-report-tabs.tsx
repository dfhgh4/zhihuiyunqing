"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/progress", label: "学情概览" },
  { href: "/report", label: "每周报告" },
];

export function LearningReportTabs() {
  const pathname = usePathname();

  return (
    <nav className="learning-tabs" aria-label="学情与报告">
      {TABS.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            className={`learning-tab${active ? " is-active" : ""}`}
            href={tab.href}
            key={tab.href}
            aria-current={active ? "page" : undefined}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
