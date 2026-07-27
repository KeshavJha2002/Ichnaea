import { checkExpectedTables, createPostgresPool } from "../index.js";

const pool = createPostgresPool();

try {
  const result = await checkExpectedTables(pool);

  if (result.missing.length > 0) {
    console.error(JSON.stringify({ ok: false, ...result }, null, 2));
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
  }
} finally {
  await pool.end();
}
