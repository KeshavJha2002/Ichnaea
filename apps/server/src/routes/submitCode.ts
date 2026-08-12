import type { FastifyReply, FastifyRequest } from "fastify";

import type { SubmitCodeErrorResponse } from "../contracts/submitCodeContract.js";
import { IdempotencyKeyReusedError, submitCode } from "../services/submitCodeService.js";

export async function handleSubmitCode(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  let result: Awaited<ReturnType<typeof submitCode>>;

  const idempotencyKey = request.headers["idempotency-key"] as string | undefined;

  try {
    result = await submitCode(request.body, idempotencyKey);
  } catch (error) {
    if (error instanceof IdempotencyKeyReusedError) {
      await reply.code(409).send({ code: "IDEMPOTENCY_KEY_REUSED" });
      return;
    }

    request.log.error(
      { err: error, requestId: request.id },
      "failed to create submission job",
    );
    const message = error instanceof Error ? error.message : "invalid request";
    const isValidationError =
      message.startsWith("request body") ||
      message.startsWith("language") ||
      message.startsWith("code") ||
      message.startsWith("Idempotency-Key");

    await writeError(
      reply,
      isValidationError ? 400 : 500,
      isValidationError ? "invalid_request" : "internal_error",
      isValidationError ? message : "failed to create job",
    );
    return;
  }

  await reply.code(result.statusCode).send(result.response);
}

async function writeError(
  reply: FastifyReply,
  statusCode: number,
  code: SubmitCodeErrorResponse["error"]["code"],
  message: string,
): Promise<void> {
  await reply.code(statusCode).send({ error: { code, message } });
}
