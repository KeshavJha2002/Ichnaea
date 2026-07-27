import { createPostgresPool, runMigrations } from "../index.js";

const pool = createPostgresPool();

try {
  const applied = await runMigrations(pool);
  console.log(JSON.stringify({ ok: true, applied }, null, 2));
} finally {
  await pool.end();
}
