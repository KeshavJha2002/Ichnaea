import { checkPostgresConnection, createPostgresPool } from "../index.js";

const pool = createPostgresPool();

try {
  const result = await checkPostgresConnection(pool);
  console.log(JSON.stringify({ ok: true, ...result }, null, 2));
} finally {
  await pool.end();
}
