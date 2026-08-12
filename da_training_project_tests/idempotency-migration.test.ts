import fs from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "..", "migrations");

describe("idempotency migration", () => {
  it("adds a new migration file numbered after 003", async () => {
    const files = await fs.readdir(MIGRATIONS_DIR);
    const sqlFiles = files.filter((f) => f.endsWith(".sql")).sort();
    const idempotencyMigration = sqlFiles.find(
      (f) => Number(f.split("_")[0]) > 3,
    );

    expect(idempotencyMigration).toBeDefined();
  });

  it("migration creates an idempotency table with the expected columns", async () => {
    const files = await fs.readdir(MIGRATIONS_DIR);
    const sqlFiles = files.filter((f) => f.endsWith(".sql")).sort();
    const idempotencyMigration = sqlFiles.find(
      (f) => Number(f.split("_")[0]) > 3,
    );

    expect(idempotencyMigration).toBeDefined();

    const content = await fs.readFile(
      path.join(MIGRATIONS_DIR, idempotencyMigration!),
      "utf8",
    );
    const lower = content.toLowerCase();

    expect(lower).toContain("create table");
    expect(lower).toContain("idempotency_key");
    expect(lower).toContain("job_id");
    expect(lower).toContain("request_fingerprint");
    expect(lower).toContain("response_payload");
    expect(lower).toContain("references jobs");
  });
});
