import { describe, expect, it } from "vitest";

import {
  checkExpectedTables,
  checkPostgresConnection,
  createPostgresPool,
  runMigrations,
} from "../src/index.js";

const shouldRun = process.env.RUN_POSTGRES_INTEGRATION === "1";

describe.skipIf(!shouldRun)("Postgres integration", () => {
  it("connects, runs migrations, and verifies expected tables", async () => {
    const pool = createPostgresPool();

    try {
      await expect(checkPostgresConnection(pool)).resolves.toMatchObject({
        database: expect.any(String),
        user: expect.any(String),
        serverVersion: expect.stringContaining("PostgreSQL"),
      });

      await runMigrations(pool);

      await expect(checkExpectedTables(pool)).resolves.toMatchObject({
        missing: [],
      });
    } finally {
      await pool.end();
    }
  });
});
