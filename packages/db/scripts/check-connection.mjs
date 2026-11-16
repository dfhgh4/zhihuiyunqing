import postgres from "postgres";

const url = process.env.DATABASE_URL ?? "postgres://k12:k12_dev_password@localhost:55432/k12";
const sql = postgres(url);

const rows = await sql`
  select current_database() as db,
         current_user as usr,
         count(*)::int as tables
  from information_schema.tables
  where table_schema = 'public'
`;

console.log(rows);
await sql.end();
