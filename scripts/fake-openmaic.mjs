import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.FAKE_OPENMAIC_PORT ?? 4010);
const CONTRACT_VERSION = "2026-11-01";

const materials = new Map();
const runs = new Map();
let generationCount = 0;
let retryCount = 0;

function json(response, status, body) {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
  });
  response.end(text);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function ownerOf(request) {
  return request.headers["x-owner-key"];
}

function runView(run) {
  return {
    runId: run.runId,
    status: run.status,
    step: run.status === "running" ? "生成场景" : "完成",
    scenesGenerated: run.status === "succeeded" ? 3 : 1,
    totalScenes: 3,
    retryable: run.failedRetryable === true,
    warning: run.warning ?? null,
    result:
      run.status === "succeeded"
        ? {
            classroomId: run.classroomId,
            url: `http://127.0.0.1:${PORT}/classrooms/${run.classroomId}`,
            scenesCount: 3,
            warning: run.warning ?? null,
          }
        : null,
  };
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/health") {
    return json(response, 200, { ok: true, version: CONTRACT_VERSION });
  }

  if (url.pathname === "/stats") {
    return json(response, 200, {
      generationCount,
      retryCount,
      runs: [...runs.values()].map((run) => ({
        runId: run.runId,
        mode: run.mode,
        status: run.status,
        polls: run.polls,
        attempts: run.attempts,
      })),
    });
  }

  const owner = ownerOf(request);
  if (!owner) {
    return json(response, 401, { error: "missing_owner" });
  }

  if (url.pathname === "/api/materials" && request.method === "POST") {
    const body = await readBody(request);
    const materialId = `mat_${randomUUID().slice(0, 8)}`;
    materials.set(materialId, {
      owner,
      size: body.byteLength,
      filename: request.headers["x-material-filename"] ?? null,
      mime: request.headers["content-type"] ?? null,
    });
    return json(response, 200, { materialId });
  }

  if (url.pathname === "/api/generate-classroom" && request.method === "POST") {
    const body = JSON.parse((await readBody(request)).toString("utf8") || "{}");
    const requirement = String(body.requirement ?? "");
    const runId = `run_${randomUUID().slice(0, 8)}`;
    const modes = [
      "warning",
      "retry",
      "hardfail",
      "slow",
      "inject-500",
      "inject-429",
      "inject-malformed",
      "inject-timeout",
      "inject-drop",
      "inject-missing",
      "poll-500",
      "poll-malformed",
    ];
    const mode = modes.find((candidate) => requirement.includes(candidate)) ?? "success";

    if (mode === "inject-500") {
      return json(response, 500, { error: "injected_500" });
    }
    if (mode === "inject-429") {
      return json(response, 429, { error: "injected_429" });
    }
    if (mode === "inject-malformed") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{not-json");
      return;
    }
    if (mode === "inject-timeout") {
      await sleep(25_000);
      return json(response, 200, { error: "late_response" });
    }
    if (mode === "inject-drop") {
      request.socket.destroy();
      return;
    }
    if (mode === "inject-missing") {
      return json(response, 200, {});
    }

    generationCount += 1;
    runs.set(runId, {
      runId,
      owner,
      requirement,
      materialIds: body.materialIds ?? [],
      status: "queued",
      polls: 0,
      attempts: 0,
      mode,
      warning: null,
      failedRetryable: false,
      classroomId: `cls_${runId.slice(4)}`,
    });

    return json(response, 200, {
      jobId: `job_${runId.slice(4)}`,
      runId,
      status: "queued",
      pollUrl: `/api/generation-runs/${runId}`,
      pollIntervalMs: 50,
    });
  }

  const runMatch = url.pathname.match(/^\/api\/generation-runs\/([^/]+)$/);
  if (runMatch && request.method === "GET") {
    const run = runs.get(runMatch[1]);
    if (!run || run.owner !== owner) {
      return json(response, 404, { error: "run_not_found" });
    }

    run.polls += 1;
    if (run.mode === "poll-500" && run.polls === 1) {
      return json(response, 500, { error: "poll_500" });
    }
    if (run.mode === "poll-malformed" && run.polls === 1) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{not-json");
      return;
    }
    const successAfter = run.mode === "slow" ? 8 : 2;
    if (run.status === "queued" && run.polls >= 2) {
      run.status = "running";
    }

    if (run.status === "running" && run.polls >= successAfter) {
      if (run.mode === "retry" && run.attempts === 0) {
        run.status = "failed";
        run.failedRetryable = true;
      } else if (run.mode === "hardfail") {
        run.status = "failed";
        run.failedRetryable = false;
      } else {
        run.status = "succeeded";
        if (run.mode === "warning") {
          run.warning = "素材不足，已生成简化版";
        }
      }
    }

    return json(response, 200, runView(run));
  }

  const retryMatch = url.pathname.match(/^\/api\/generation-runs\/([^/]+)\/retry$/);
  if (retryMatch && request.method === "POST") {
    await readBody(request);
    const run = runs.get(retryMatch[1]);
    if (!run || run.owner !== owner) {
      return json(response, 404, { error: "run_not_found" });
    }
    if (run.status !== "failed" || !run.failedRetryable) {
      return json(response, 409, { error: "not_retryable" });
    }
    run.status = "queued";
    run.polls = 0;
    run.attempts += 1;
    run.failedRetryable = false;
    retryCount += 1;
    return json(response, 200, { status: "queued", runId: run.runId });
  }

  return json(response, 404, { error: "not_found" });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`fake-openmaic listening on http://127.0.0.1:${PORT}`);
});
