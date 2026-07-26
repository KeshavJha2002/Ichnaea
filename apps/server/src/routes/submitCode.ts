import type { IncomingMessage, ServerResponse } from "node:http";

import { submitCode } from "../services/submitCodeService";

export async function handleSubmitCode(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const body = await readJsonBody(request);
  const result = await submitCode(body);

  response.writeHead(202, { "content-type": "application/json" });
  response.end(JSON.stringify(result));
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
