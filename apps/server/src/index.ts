import { loadServerConfig } from "./config/serverConfig.js";
import { createConfiguredServer } from "./http/createServer.js";

const config = loadServerConfig();
const server = await createConfiguredServer();

await server.listen({ port: config.port, host: config.host });
server.log.info(`server listening on ${config.host}:${config.port}`);
