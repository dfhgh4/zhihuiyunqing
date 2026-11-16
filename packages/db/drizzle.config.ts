import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./src",
  dbCredentials: {
    host: "127.0.0.1",
    port: 55432,
    user: "k12",
    password: "k12_dev_password",
    database: "k12",
    ssl: false,
  },
  strict: true,
  verbose: true,
});
