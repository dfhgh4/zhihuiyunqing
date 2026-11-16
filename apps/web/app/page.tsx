export default function HomePage() {
  return (
    <main
      style={{
        fontFamily: "system-ui, sans-serif",
        maxWidth: 760,
        margin: "80px auto",
        padding: "0 24px",
        lineHeight: 1.7,
      }}
    >
      <h1>K12 诊断驱动学习与教学引擎</h1>
      <p>Gate 0 工程基线已就绪：Next.js 应用、数据库迁移、RLS 策略和冒烟脚本。</p>
      <ul>
        <li>
          健康检查：<a href="/api/health">/api/health</a>
        </li>
        <li>数据库：PostgreSQL 16 + pgvector</li>
        <li>Gate 0 冒烟：pnpm gate0:smoke</li>
      </ul>
    </main>
  );
}
