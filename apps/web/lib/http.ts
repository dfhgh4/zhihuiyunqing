import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { AppError } from "@k12/domain";

import { logger } from "./logger";
import { captureException } from "./observability";
import { newRequestId } from "./request-context";

export type ApiContext = { requestId: string };

export function ok(data: unknown, requestId: string, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { "x-request-id": requestId },
  });
}

export function fail(
  code: string,
  message: string,
  status: number,
  requestId: string,
  details?: unknown,
): NextResponse {
  return NextResponse.json(
    { code, message, requestId, details },
    { status, headers: { "x-request-id": requestId } },
  );
}

export async function apiHandler(
  fn: (ctx: ApiContext) => Promise<NextResponse | Response>,
): Promise<Response> {
  const requestId = newRequestId();
  try {
    return await fn({ requestId });
  } catch (error) {
    if (error instanceof AppError) {
      logger.warn({ requestId, code: error.code, message: error.message }, "api error");
      return fail(error.code, error.message, error.httpStatus, requestId, error.details);
    }
    if (error instanceof ZodError) {
      return fail("VALIDATION_ERROR", "请求参数不合法", 400, requestId, error.flatten());
    }
    logger.error({ requestId, error }, "unhandled api error");
    void captureException(error, {
      requestId,
      source: "server",
      tags: { scope: "api" },
    });
    return fail("INTERNAL_ERROR", "服务内部错误", 500, requestId);
  }
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError("VALIDATION_ERROR", "请求体必须是合法 JSON", 400);
  }
}
