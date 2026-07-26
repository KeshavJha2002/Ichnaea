export type ServerConfig = {
  port: number;
};

export function loadServerConfig(): ServerConfig {
  return {
    port: Number(process.env.PORT ?? 3000),
  };
}
