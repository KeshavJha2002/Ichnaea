import type { FastifyInstance } from "fastify";

import { handleJobArtifact } from "./jobArtifacts.js";
import { handleJobResult } from "./jobResult.js";
import { handleJobStatus } from "./jobStatus.js";
import { handleSubmitCode } from "./submitCode.js";

export function registerRoutes(server: FastifyInstance): void {
  server.post("/v1/submitCode", handleSubmitCode);

  server.get("/v1/jobs/:signedJobId", handleJobStatus);
  server.get("/v1/jobs/:signedJobId/result", handleJobResult);
  server.get("/v1/jobs/:signedJobId/artifacts/:kind", handleJobArtifact);
}
