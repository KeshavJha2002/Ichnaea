import type { IncomingMessage, ServerResponse } from "node:http";

import { getJobStatus } from "../services/jobStatusService";

export async function handleJobStatus(
  _request: IncomingMessage,
  response: ServerResponse,
  signedJobId: string,
): Promise<void> {
  const result = await getJobStatus(signedJobId);

  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(result));
}
