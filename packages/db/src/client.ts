import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as relations from "./relations";
import * as schema from "./schema";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://k12:k12_dev_password@localhost:55432/k12";

const queryClient = postgres(connectionString, {
  max: 10,
  idle_timeout: 20,
  connect_timeout: 10,
});

export const db = drizzle(queryClient, {
  schema: { ...schema, ...relations },
});

export { queryClient };
