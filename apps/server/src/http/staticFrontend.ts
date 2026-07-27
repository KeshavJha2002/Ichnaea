import fs from "node:fs";
import path from "node:path";

import fastifyStatic from "@fastify/static";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

export async function registerStaticFrontend(
  server: FastifyInstance,
  frontendDistDir: string | null,
): Promise<void> {
  if (!frontendDistDir) {
    return;
  }

  const root = resolveFrontendDistDir(frontendDistDir);
  const indexPath = path.join(root, "index.html");

  if (!fs.existsSync(indexPath)) {
    server.log.warn({ root }, "frontend dist directory is not available");
    return;
  }

  await server.register(fastifyStatic, {
    root,
    prefix: "/",
    decorateReply: true,
  });

  server.setNotFoundHandler(async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.raw.url?.startsWith("/v1/")) {
      await reply.code(404).send({
        error: {
          code: "not_found",
          message: "route not found",
        },
      });
      return;
    }

    await reply.type("text/html").sendFile("index.html");
  });
}

function resolveFrontendDistDir(frontendDistDir: string): string {
  if (path.isAbsolute(frontendDistDir)) {
    return frontendDistDir;
  }

  const cwdPath = path.resolve(frontendDistDir);
  if (fs.existsSync(path.join(cwdPath, "index.html"))) {
    return cwdPath;
  }

  return path.resolve(process.cwd(), "..", "..", frontendDistDir);
}
