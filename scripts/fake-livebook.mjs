import { createServer } from "node:http";

const PORT = Number(process.env.FAKE_LIVEBOOK_PORT ?? 4020);

const HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Livebook Fixture</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 24px; color: #1f2933; }
    h1 { font-size: 20px; }
    #status { color: #52606d; }
  </style>
</head>
<body>
  <h1>Livebook 互动课（测试夹具）</h1>
  <p id="status">初始化…</p>
  <script>
    const params = new URLSearchParams(location.search);
    const mode = params.get("mode") || "valid";
    const required = (params.get("required") || "").split(",").filter(Boolean);
    const base = {
      version: "1.0",
      lessonId: params.get("lessonId"),
      contentVersionId: params.get("contentVersionId"),
      sessionId: params.get("sessionId"),
      occurredAt: new Date().toISOString(),
    };
    const status = document.getElementById("status");

    function send(seq, type, payload, override = {}) {
      parent.postMessage({ ...base, ...override, seq, type, payload }, "*");
    }

    if (mode === "forged") {
      status.textContent = "发送伪造事件…";
      send(1, "lesson.started", {}, { lessonId: "forged-lesson" });
      send(2, "lesson.progress", { progress: 50 }, { version: "0.9" });
      send(3, "lesson.completed", { requiredInteractionIds: required }, { sessionId: "forged-session" });
    } else if (mode === "missing") {
      status.textContent = "完成但缺少必要交互…";
      send(1, "lesson.started", {});
      setTimeout(() => send(2, "lesson.completed", { requiredInteractionIds: [] }), 200);
    } else if (mode === "replay") {
      status.textContent = "发送重复 seq…";
      send(1, "lesson.progress", { progress: 30 });
      send(1, "lesson.progress", { progress: 60 });
      setTimeout(() => send(2, "lesson.completed", { requiredInteractionIds: required }), 300);
    } else {
      status.textContent = "互动课进行中…";
      send(1, "lesson.started", {});
      send(2, "lesson.progress", { progress: 40 });
      setTimeout(
        () => send(3, "lesson.completed", { progress: 100, requiredInteractionIds: required }),
        300,
      );
    }
  </script>
</body>
</html>`;

const server = createServer((request, response) => {
  const url = new URL(request.url, `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/health") {
    const body = JSON.stringify({ ok: true });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(body);
    return;
  }

  if (url.pathname === "/classroom" || url.pathname === "/") {
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'",
      "x-content-type-options": "nosniff",
    });
    response.end(HTML);
    return;
  }

  response.writeHead(404, { "content-type": "text/plain" });
  response.end("not found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`fake-livebook listening on http://127.0.0.1:${PORT}`);
});
