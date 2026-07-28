import type { FastifyReply, FastifyRequest } from "fastify";

import { getJobResult } from "../services/jobResultService.js";

type JobResultParams = {
  signedJobId: string;
};

export async function handleJobResult(
  request: FastifyRequest<{ Params: JobResultParams }>,
  reply: FastifyReply,
): Promise<void> {
  try {
    const result = await getJobResult(request.params.signedJobId);
    await reply.code(200).send(result);
  } catch (error) {
    await reply.code(404).send({
      error: {
        code: "job_not_found",
        message: error instanceof Error ? error.message : "job not found",
      },
    });
  }
}
