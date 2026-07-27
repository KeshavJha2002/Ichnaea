import { Pool, type PoolConfig } from "pg";

import { loadPostgresConfig, type PostgresConfig } from "@tracer/config";

export function createPostgresPool(
  config: PostgresConfig = loadPostgresConfig(),
): Pool {
  const poolConfig: PoolConfig = config.connectionString
    ? {
        connectionString: config.connectionString,
        max: config.maxPoolSize,
        ssl: config.ssl ? { rejectUnauthorized: false } : false,
      }
    : {
        host: config.host,
        port: config.port,
        database: config.database,
        user: config.user,
        password: config.password,
        max: config.maxPoolSize,
        ssl: config.ssl ? { rejectUnauthorized: false } : false,
      };

  return new Pool(poolConfig);
}

export type PostgresConnectionCheck = {
  database: string;
  user: string;
  serverVersion: string;
};

export async function checkPostgresConnection(
  pool: Pool,
): Promise<PostgresConnectionCheck> {
  const result = await pool.query<{
    database: string;
    user_name: string;
    server_version: string;
  }>(
    "SELECT current_database() AS database, current_user AS user_name, version() AS server_version",
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error("Postgres connection check returned no rows");
  }

  return {
    database: row.database,
    user: row.user_name,
    serverVersion: row.server_version,
  };
}
