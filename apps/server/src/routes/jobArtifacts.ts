import type { ArtifactKind } from "@tracer/core";
import type { FastifyReply, FastifyRequest } from "fastify";

import { readJobArtifact } from "../services/jobArtifactService.js";

type JobArtifactParams = {
  signedJobId: string;
  kind: ArtifactKind;
};

export async function handleJobArtifact(
  request: FastifyRequest<{ Params: JobArtifactParams }>,
  reply: FastifyReply,
): Promise<void> {
  try {
    const artifact = await readJobArtifact(request.params.signedJobId, request.params.kind);
    await reply
      .code(200)
      .header("Content-Type", artifact.contentType)
      .header("X-Tracer-Object-Id", artifact.objectId)
      .send(artifact.body);
  } catch (error) {
    await reply.code(404).send({
      error: {
        code: "artifact_not_found",
        message: error instanceof Error ? error.message : "artifact not found",
      },
    });
  }
}
