import { requireSession } from "@/lib/auth";
import { apiHandler, fail, ok } from "@/lib/http";
import { uploadMaterial } from "@/lib/openmaic-service";

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const contentType = request.headers.get("content-type") ?? "application/octet-stream";
    const encoded = request.headers.get("x-material-filename") ?? "material.bin";
    let filename = "material.bin";
    try {
      filename = decodeURIComponent(encoded);
    } catch {
      filename = encoded;
    }

    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > 20 * 1024 * 1024) {
      return fail("VALIDATION_ERROR", "素材超过 20MB 限制", 413, requestId);
    }

    const result = await uploadMaterial(
      {
        orgId: session.orgId,
        userId: session.userId,
        role: session.role,
      },
      {
        bytes: new Uint8Array(buffer),
        filename,
        mime: contentType,
      },
    );

    return ok({ material: result }, requestId, 201);
  });
}
