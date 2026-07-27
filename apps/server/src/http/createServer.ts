import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";

import { loadServerConfig } from "../config/serverConfig.js";
import { registerRoutes } from "../routes/index.js";
import { registerRequestGuards } from "../security/requestGuards.js";
import { registerStaticFrontend } from "./staticFrontend.js";

export function createServer(options: FastifyServerOptions = { logger: true }): FastifyInstance {
  const server = Fastify(options);

  registerRequestGuards(server);
  registerRoutes(server);

  return server;
}

export async function createConfiguredServer(
  options: FastifyServerOptions = { logger: true },
): Promise<FastifyInstance> {
  const server = createServer(options);
  const config = loadServerConfig();

  await registerStaticFrontend(server, config.frontendDistDir);

  return server;
}
