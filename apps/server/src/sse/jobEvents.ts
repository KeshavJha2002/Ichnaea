import type { FastifyReply } from "fastify";

export function writeSseEvent(
  reply: FastifyReply,
  event: string,
  data: unknown,
): void {
  const response = reply.raw;

  response.write(`event: ${event}\n`);
  response.write(`data: ${JSON.stringify(data)}\n\n`);
}
