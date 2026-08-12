import { afterEach, describe, expect, it, vi } from "vitest";

const IdempotencyKeyReusedErrorImpl = class extends Error {
  constructor() {
    super("Idempotency key reused with different payload");
    this.name = "IdempotencyKeyReusedError";
  }
};

vi.mock("../apps/server/src/services/submitCodeService.js", () => ({
  submitCode: vi.fn(),
  IdempotencyKeyReusedError: IdempotencyKeyReusedErrorImpl,
}));

const { submitCode } = await import(
  "../apps/server/src/services/submitCodeService.js"
);
const IdempotencyKeyReusedError = IdempotencyKeyReusedErrorImpl;
const { createServer } = await import("../apps/server/src/http/createServer.js");
const { resetSubmitRequestGuardsForTests } = await import(
  "../apps/server/src/security/requestGuards.js"
);

const mockedSubmitCode = vi.mocked(submitCode);

const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  await Promise.all(servers.map((server) => server.close()));
  servers.length = 0;
  resetSubmitRequestGuardsForTests();
  vi.resetAllMocks();
});

function testServer(): ReturnType<typeof createServer> {
  const server = createServer({ logger: false });
  servers.push(server);
  return server;
}

const SUBMIT_PAYLOAD = {
  language: "cpp",
  code: "int main() { return 0; }",
  input: [1, 2, 3],
};

const RESPONSE_FIXTURE = {
  job_id: "job_signed.abc123",
  status: "ready_s1" as const,
  status_url: "/v1/jobs/job_signed.abc123",
  result_url: "/v1/jobs/job_signed.abc123/result",
  expires_at: "2026-07-27T06:00:00.000Z",
};

describe("idempotency route-level behavior", () => {
  it("returns 202 for first submission with idempotency key", async () => {
    mockedSubmitCode.mockResolvedValue({
      response: RESPONSE_FIXTURE,
      statusCode: 202,
    } as any);

    const server = testServer();
    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      headers: { "idempotency-key": "first-key" },
      payload: SUBMIT_PAYLOAD,
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual(RESPONSE_FIXTURE);
  });

  it("passes the idempotency key header to the service layer", async () => {
    mockedSubmitCode.mockResolvedValue({
      response: RESPONSE_FIXTURE,
      statusCode: 202,
    } as any);

    const server = testServer();
    await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      headers: { "idempotency-key": "my-key-123" },
      payload: SUBMIT_PAYLOAD,
    });

    expect(mockedSubmitCode).toHaveBeenCalledWith(
      expect.anything(),
      "my-key-123",
    );
  });

  it("returns 200 for a duplicate submission with the same key", async () => {
    mockedSubmitCode.mockResolvedValue({
      response: RESPONSE_FIXTURE,
      statusCode: 200,
    } as any);

    const server = testServer();
    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      headers: { "idempotency-key": "dup-key" },
      payload: SUBMIT_PAYLOAD,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(RESPONSE_FIXTURE);
  });

  it("returns 409 with IDEMPOTENCY_KEY_REUSED for mismatched payload", async () => {
    expect(IdempotencyKeyReusedError).toBeDefined();
    mockedSubmitCode.mockRejectedValue(new IdempotencyKeyReusedError());

    const server = testServer();
    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      headers: { "idempotency-key": "reused-key" },
      payload: SUBMIT_PAYLOAD,
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("409 response body contains only the code field", async () => {
    mockedSubmitCode.mockRejectedValue(new IdempotencyKeyReusedError());

    const server = testServer();
    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      headers: { "idempotency-key": "reused-key-2" },
      payload: SUBMIT_PAYLOAD,
    });

    const body = response.json();
    expect(Object.keys(body)).toEqual(["code"]);
    expect(body.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("returns 202 when no idempotency key header is provided", async () => {
    mockedSubmitCode.mockResolvedValue({
      response: RESPONSE_FIXTURE,
      statusCode: 202,
    } as any);

    const server = testServer();
    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      payload: SUBMIT_PAYLOAD,
    });

    expect(response.statusCode).toBe(202);
  });

  it("does not pass an idempotency key when header is absent", async () => {
    mockedSubmitCode.mockResolvedValue({
      response: RESPONSE_FIXTURE,
      statusCode: 202,
    } as any);

    const server = testServer();
    await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      payload: SUBMIT_PAYLOAD,
    });

    expect(mockedSubmitCode).toHaveBeenCalledWith(
      expect.anything(),
      undefined,
    );
  });

  it("returns 400 for invalid idempotency key format", async () => {
    mockedSubmitCode.mockRejectedValue(
      new Error("Idempotency-Key header must be 1-128 characters from [A-Za-z0-9_.-]"),
    );

    const server = testServer();
    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      headers: { "idempotency-key": "invalid key!" },
      payload: SUBMIT_PAYLOAD,
    });

    expect(response.statusCode).toBe(400);
  });

  it("preserves existing validation errors alongside idempotency", async () => {
    mockedSubmitCode.mockRejectedValue(new Error("language must be cpp"));

    const server = testServer();
    const response = await server.inject({
      method: "POST",
      url: "/v1/submitCode",
      headers: { "idempotency-key": "valid-key" },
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
});
