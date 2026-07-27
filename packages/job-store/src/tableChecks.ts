import type { Pool } from "pg";

export const EXPECTED_TABLES = [
  "jobs",
  "runtime_store",
  "schema_migrations",
] as const;

export type ExpectedTable = (typeof EXPECTED_TABLES)[number];

export type TableCheckResult = {
  expected: ExpectedTable[];
  existing: string[];
  missing: ExpectedTable[];
};

export async function checkExpectedTables(pool: Pool): Promise<TableCheckResult> {
  const result = await pool.query<{ table_name: string }>(
    `
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ANY($1::text[])
      ORDER BY table_name
    `,
    [EXPECTED_TABLES],
  );

  const existing = result.rows.map((row) => row.table_name);
  const missing = EXPECTED_TABLES.filter((table) => !existing.includes(table));

  return {
    expected: [...EXPECTED_TABLES],
    existing,
    missing,
  };
}
