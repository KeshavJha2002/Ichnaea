export type ServerConfig = {
  host: string;
  port: number;
  frontendDistDir: string | null;
};

export function loadServerConfig(): ServerConfig {
  return {
    host: process.env.HOST ?? "0.0.0.0",
    port: Number(process.env.PORT ?? 3000),
    frontendDistDir: process.env.FRONTEND_DIST_DIR ?? null,
  };
}
