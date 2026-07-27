import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/services/submitCodeService.js", () => ({
  submitCode: vi.fn(),
}));

vi.mock("../src/services/jobStatusService.js", () => ({
  getJobStatus: vi.fn(),
}));

vi.mock("../src/services/jobEventsService.js", () => ({
  readJobEventSnapshot: vi.fn(),
}));

vi.mock("../src/services/jobArtifactService.js", () => ({
  readJobArtifact: vi.fn(),
}));

const { submitCode } = await import("../src/services/submitCodeService.js");
const { getJobStatus } = await import("../src/services/jobStatusService.js");
const { readJobEventSnapshot } = await import("../src/services/jobEventsService.js");
const { readJobArtifact } = await import("../src/services/jobArtifactService.js");
const { createServer } = await import("../src/http/createServer.js");
const { registerStaticFrontend } = await import("../src/http/staticFrontend.js");
const { resetSubmitRequestGuardsForTests } = await import(
  "../src/security/requestGuards.js"
);

const mockedSubmitCode = vi.mocked(submitCode);
const mockedGetJobStatus = vi.mocked(getJobStatus);
const mockedReadJobEventSnapshot = vi.mocked(readJobEventSnapshot);
const mockedReadJobArtifact = vi.mocked(readJobArtifact);

const servers: Array<ReturnType<typeof createServer>> = [];
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(servers.map((server) => server.close()));
  await Promise.all(tempDirs.map((directory) => fs.rm(directory, { recursive: true, force: true })));
  servers.length = 0;
  tempDirs.length = 0;
  delete process.env.SUBMIT_API_KEY;
  delete process.env.SUBMIT_RATE_LIMIT_MAX_PER_MINUTE;
  resetSubmitRequestGuardsForTests();
  vi.resetAllMocks();
});

function testServer(): ReturnType<typeof createServer> {
  const server = createServer({ logger: false });
  servers.push(server);
  return server;
}

async function tempDir(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "tracer-server-"));
  tempDirs.push(directory);
  return directory;
}

async function staticTestServer(frontendDistDir: string): Promise<ReturnType<typeof createServer>> {
  const server = testServer();
  await registerStaticFrontend(server, frontendDistDir);
  return server;
}

describe("server routes", () => {
  it("accepts a valid C++ submission", async () => {
    mockedSubmitCode.mockResolvedValue({
      job_id: "job_signed",
      status: "ready_s1",
      status_url: "/v1/jobs/job_signed",
      events_url: "/v1/jobs/job_signed/events",
      expires_at: "2026-07-27T00:00:00.000Z",
    });

    const server = testServer();

    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      payload: {
        language: "cpp",
        code: "int main() { return 0; }",
        input: [3, 1, 5, 8],
      },
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({
      job_id: "job_signed",
      status: "ready_s1",
      status_url: "/v1/jobs/job_signed",
      events_url: "/v1/jobs/job_signed/events",
      expires_at: "2026-07-27T00:00:00.000Z",
    });
    expect(mockedSubmitCode).toHaveBeenCalledWith({
      language: "cpp",
      code: "int main() { return 0; }",
      input: [3, 1, 5, 8],
    });
  });

  it("returns validation errors from submission", async () => {
    mockedSubmitCode.mockRejectedValue(new Error("language must be cpp"));

    const server = testServer();

    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      payload: {
        language: "python",
        code: "print(1)",
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: "invalid_request",
        message: "language must be cpp",
      },
    });
  });

  it("rejects submissions without the configured API key", async () => {
    process.env.SUBMIT_API_KEY = "secret-submit-key";

    const server = testServer();

    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      payload: {
        language: "cpp",
        code: "int main() { return 0; }",
      },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: {
        code: "unauthorized",
        message: "invalid submit api key",
      },
    });
    expect(mockedSubmitCode).not.toHaveBeenCalled();
  });

  it("rate limits submissions per client", async () => {
    process.env.SUBMIT_RATE_LIMIT_MAX_PER_MINUTE = "1";
    mockedSubmitCode.mockResolvedValue({
      job_id: "job_signed",
      status: "ready_s1",
      status_url: "/v1/jobs/job_signed",
      events_url: "/v1/jobs/job_signed/events",
      expires_at: "2026-07-27T00:00:00.000Z",
    });

    const server = testServer();
    const payload = {
      language: "cpp",
      code: "int main() { return 0; }",
    };

    const first = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      payload,
    });
    const second = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      payload,
    });

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(429);
    expect(second.json()).toEqual({
      error: {
        code: "rate_limited",
        message: "too many submissions",
      },
    });
    expect(mockedSubmitCode).toHaveBeenCalledTimes(1);
  });

  it("returns internal errors from submission persistence failures", async () => {
    mockedSubmitCode.mockRejectedValue(new Error("connection refused"));

    const server = testServer();

    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      payload: {
        language: "cpp",
        code: "int main() { return 0; }",
      },
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      error: {
        code: "internal_error",
        message: "failed to create job",
      },
    });
  });

  it("returns job status by signed public job id", async () => {
    mockedGetJobStatus.mockResolvedValue({
      job_id: "job_signed",
      status: "ready_s1",
    });

    const server = testServer();

    const response = await server.inject({
      method: "GET",
      url: "/v1/jobs/job_signed",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      job_id: "job_signed",
      status: "ready_s1",
    });
  });

  it("returns 404 for unknown or invalid job ids", async () => {
    mockedGetJobStatus.mockRejectedValue(new Error("job not found"));

    const server = testServer();

    const response = await server.inject({
      method: "GET",
      url: "/v1/jobs/job_missing",
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: {
        code: "job_not_found",
        message: "job not found",
      },
    });
  });

  it("streams terminal job events over SSE", async () => {
    mockedReadJobEventSnapshot.mockResolvedValue({
      job: {
        jobId: "internal-job-id",
        signedPublicJobId: "job_signed",
        language: "cpp",
        status: "completed",
        originalCodeObjectId: null,
        inputObjectId: null,
        outputObjectId: "objects/output",
        error: null,
        artifactManifest: {
          jobId: "internal-job-id",
          createdAt: "2026-07-27T00:01:00.000Z",
          artifacts: [{ kind: "trace_jsonl", objectId: "objects/trace.jsonl" }],
        },
        expiresAt: new Date("2026-07-27T06:00:00.000Z"),
        createdAt: new Date("2026-07-27T00:00:00.000Z"),
        updatedAt: new Date("2026-07-27T00:01:00.000Z"),
      },
      terminal: true,
      events: [
        {
          event: "execution_completed",
          data: {
            job_id: "job_signed",
            status: "completed",
            static_json_object_id: null,
            trace_jsonl_object_id: "objects/trace.jsonl",
            artifacts: [{ kind: "trace_jsonl", objectId: "objects/trace.jsonl" }],
          },
        },
      ],
    });

    const server = testServer();

    const response = await server.inject({
      method: "GET",
      url: "/v1/jobs/job_signed/events",
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    expect(response.body).toContain("event: connected");
    expect(response.body).toContain("event: execution_completed");
    expect(response.body).toContain("objects/trace.jsonl");
  });

  it("returns job artifacts by kind", async () => {
    mockedReadJobArtifact.mockResolvedValue({
      objectId: "objects/static.json",
      contentType: "application/json",
      body: Buffer.from("{\"schemaVersion\":1}\n"),
    });

    const server = testServer();

    const response = await server.inject({
      method: "GET",
      url: "/v1/jobs/job_signed/artifacts/static_json",
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.headers["x-tracer-object-id"]).toBe("objects/static.json");
    expect(response.body).toBe("{\"schemaVersion\":1}\n");
    expect(mockedReadJobArtifact).toHaveBeenCalledWith("job_signed", "static_json");
  });

  it("serves built frontend routes without shadowing API 404s", async () => {
    const frontendDistDir = await tempDir();
    await fs.writeFile(
      path.join(frontendDistDir, "index.html"),
      "<!doctype html><html><body><div id=\"root\"></div></body></html>",
      "utf8",
    );
    const server = await staticTestServer(frontendDistDir);

    const frontendResponse = await server.inject({
      method: "GET",
      url: "/replay/job_signed",
      headers: {
        accept: "text/html",
      },
    });
    const apiResponse = await server.inject({
      method: "GET",
      url: "/v1/missing",
    });

    expect(frontendResponse.statusCode).toBe(200);
    expect(frontendResponse.headers["content-type"]).toContain("text/html");
    expect(frontendResponse.body).toContain("<!doctype html>");
    expect(apiResponse.statusCode).toBe(404);
    expect(apiResponse.json()).toEqual({
      error: {
        code: "not_found",
        message: "route not found",
      },
    });
  });
});
