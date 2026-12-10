import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const packageJson = require.resolve("pdfjs-dist/package.json");
const source = join(dirname(packageJson), "build", "pdf.worker.min.mjs");
const targetDir = join(process.cwd(), "public");
mkdirSync(targetDir, { recursive: true });
copyFileSync(source, join(targetDir, "pdf.worker.min.mjs"));
console.log("pdf.worker.min.mjs copied to public/");
