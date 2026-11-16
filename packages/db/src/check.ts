import { queryClient } from "./client";

const rows = await queryClient<{ tables: number }[]>`
  select count(*)::int as tables
  from information_schema.tables
  where table_schema = 'public'
    and table_type = 'BASE TABLE'
`;

console.log({
  database: "k12",
  tables: rows[0]?.tables ?? 0,
});

await queryClient.end();
