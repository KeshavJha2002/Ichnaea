import fs from "node:fs/promises";
import path from "node:path";

import type { Pool } from "pg";

export type AppliedMigration = {
  version: string;
  filename: string;
};

export async function runMigrations(pool: Pool): Promise<AppliedMigration[]> {
  const migrationsDir = await resolveMigrationsDir();
  const files = (await fs.readdir(migrationsDir))
    .filter((file) => file.endsWith(".sql"))
    .sort();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const applied: AppliedMigration[] = [];

  for (const filename of files) {
    const version = filename.split("_")[0];
    if (!version) {
      throw new Error(`invalid migration filename: ${filename}`);
    }

    const existing = await pool.query(
      "SELECT version FROM schema_migrations WHERE version = $1",
      [version],
    );

    if (existing.rowCount && existing.rowCount > 0) {
      continue;
    }

    const sql = await fs.readFile(path.join(migrationsDir, filename), "utf8");
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_migrations (version, filename) VALUES ($1, $2)",
        [version, filename],
      );
      await client.query("COMMIT");
      applied.push({ version, filename });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  return applied;
}

export async function resolveMigrationsDir(
  startDir: string = process.cwd(),
): Promise<string> {
  let current = path.resolve(startDir);

  while (true) {
    const candidate = path.join(current, "migrations");

    try {
      const stats = await fs.stat(candidate);
      if (stats.isDirectory()) {
        return candidate;
      }
    } catch {
      // Keep walking upward.
    }

    const parent = path.dirname(current);
    if (parent === current) {
      throw new Error(`could not find migrations directory from ${startDir}`);
    }

    current = parent;
  }
}
