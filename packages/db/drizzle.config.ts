import { defineConfig } from "drizzle-kit";

const url = process.env.DATABASE_URL ?? "postgres://k12:k12_dev_password@localhost:55432/k12";

export default defineConfig({
  schema: "./src/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url },
  verbose: true,
  strict: true,
});
