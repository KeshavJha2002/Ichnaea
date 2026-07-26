import type { IncomingMessage, ServerResponse } from "node:http";

import { handleJobStatus } from "./jobStatus";
import { handleSubmitCode } from "./submitCode";

export async function routeRequest(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const method = request.method ?? "GET";
  const url = new URL(request.url ?? "/", "http://localhost");

  if (method === "POST" && url.pathname === "/v1/submitCode") {
    await handleSubmitCode(request, response);
    return;
  }

  if (method === "GET" && url.pathname.startsWith("/v1/jobs/")) {
    await handleJobStatus(request, response, url.pathname.split("/").at(-1) ?? "");
    return;
  }

  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "not_found" }));
}
