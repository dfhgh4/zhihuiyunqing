import { resolve } from "node:path";

process.loadEnvFile?.(resolve(process.cwd(), "../../.env"));

const EXPORT_ID = "e2894d4c-3e8a-40a6-8369-cd82d5238477";
const ASSET_ID = "c971e14f-2e1c-4ae9-9c19-526f336c0d33";
const STORAGE_KEY =
  "paper-exports/00000000-0000-0000-0000-000000000001/e2894d4c-3e8a-40a6-8369-cd82d5238477.docx";

async function main(): Promise<void> {
  const { eq } = await import("drizzle-orm");
  const { assets, db, jobs, paperExports, queryClient } = await import("@k12/db");
  const { objectStorageSettings } = await import("../lib/object-storage");
  const { DeleteObjectCommand, S3Client } = await import("@aws-sdk/client-s3");

  const settings = objectStorageSettings();
  if (settings) {
    const client = new S3Client({
      endpoint: settings.endpoint,
      region: settings.region,
      forcePathStyle: settings.forcePathStyle,
      credentials: {
        accessKeyId: settings.accessKey,
        secretAccessKey: settings.secretKey,
      },
    });
    await client.send(
      new DeleteObjectCommand({ Bucket: settings.bucket, Key: STORAGE_KEY }),
    );
  }

  await db.delete(jobs).where(eq(jobs.idempotencyKey, `paper-export:${EXPORT_ID}`));
  await db.delete(paperExports).where(eq(paperExports.id, EXPORT_ID));
  await db.delete(assets).where(eq(assets.id, ASSET_ID));
  console.log("cleanup done", { EXPORT_ID, ASSET_ID, storageDeleted: Boolean(settings) });
  await queryClient.end({ timeout: 5 });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
