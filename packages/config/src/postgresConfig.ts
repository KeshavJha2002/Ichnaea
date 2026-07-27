export type PostgresConfig = {
  connectionString?: string;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  maxPoolSize: number;
};

export function loadPostgresConfig(env: NodeJS.ProcessEnv = process.env): PostgresConfig {
  return {
    connectionString: env.DATABASE_URL,
    host: env.POSTGRES_HOST ?? "localhost",
    port: readNumber(env.POSTGRES_PORT, 5432),
    database: env.POSTGRES_DB ?? "tracer",
    user: env.POSTGRES_USER ?? "tracer",
    password: env.POSTGRES_PASSWORD ?? "tracer",
    ssl: readBoolean(env.POSTGRES_SSL, false),
    maxPoolSize: readNumber(env.POSTGRES_MAX_POOL_SIZE, 10),
  };
}

function readNumber(value: string | undefined, fallback: number): number {
  if (value === undefined || value.length === 0) {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`invalid numeric config value: ${value}`);
  }

  return parsed;
}

function readBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.length === 0) {
    return fallback;
  }

  return value === "true" || value === "1";
}
