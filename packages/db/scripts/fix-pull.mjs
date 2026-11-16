import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const schemaPath = fileURLToPath(new URL("../src/schema.ts", import.meta.url));
let text = await readFile(schemaPath, "utf8");

const circularFk =
  /\n\s*foreignKey\(\{\s*columns: \[table\.publishedVersionId\],\s*foreignColumns: \[contentVersions\.id\],\s*name: "content_items_published_version_fk"\s*\}\)\.onDelete\("set null"\),/;

if (circularFk.test(text)) {
  text = text.replace(
    circularFk,
    "\n\t// 数据库仍有 content_items_published_version_fk；此处省略以避免\n\t// content_items <-> content_versions 的循环类型推导，查询不受影响。",
  );
  await writeFile(schemaPath, text);
  console.log("Removed circular content_items -> content_versions FK from Drizzle schema");
} else {
  console.log("Circular FK not found; schema left unchanged");
}

// pull 生成的 SQL/meta 与 infra/db/migrations 重复，清理掉，保持单一迁移来源。
const srcDir = new URL("../src/", import.meta.url);
for (const file of await readdir(srcDir)) {
  if (file.endsWith(".sql")) {
    await rm(new URL(file, srcDir), { force: true });
  }
}
await rm(new URL("meta/", srcDir), { recursive: true, force: true });
