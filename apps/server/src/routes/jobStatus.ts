import type { FastifyReply, FastifyRequest } from "fastify";

import { getJobStatus } from "../services/jobStatusService.js";

type JobStatusParams = {
  signedJobId: string;
};

export async function handleJobStatus(
  request: FastifyRequest<{ Params: JobStatusParams }>,
  reply: FastifyReply,
): Promise<void> {
  try {
    const result = await getJobStatus(request.params.signedJobId);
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
