import crypto from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

const producerMock = vi.hoisted(() => ({
  publishTraceJobRequested: vi.fn(),
  stop: vi.fn(),
}));

vi.mock("node:fs/promises", () => ({
  default: {
    mkdir: vi.fn(),
    rename: vi.fn(),
    writeFile: vi.fn(),
  },
}));

vi.mock("@tracer/config", () => ({
  loadRuntimeConfig: vi.fn(() => ({
    imageName: "tracer-cpp-runtime:local",
    poolSize: 6,
    memoryLimit: "150m",
    inputRoot: ".runtime/input",
    objectRoot: ".runtime/objects",
    containerPrefix: "tracer-cpp-runtime",
  })),
}));

const idempotencyStore = vi.hoisted(() => {
  const records = new Map<string, any>();
  return {
    records,
    reset: () => records.clear(),
  };
});

const mockClient = vi.hoisted(() => ({
  query: vi.fn(),
  release: vi.fn(),
}));

vi.mock("@tracer/job-store", () => ({
  createJob: vi.fn(),
  createIdempotencyKey: vi.fn(),
  getIdempotencyKey: vi.fn(),
  createPostgresPool: vi.fn(() => ({
    connect: vi.fn(() => Promise.resolve(mockClient)),
    end: vi.fn(),
    query: vi.fn(),
  })),
}));

vi.mock("@tracer/job-queue", () => ({
  createKafkaJobProducer: vi.fn(() => producerMock),
}));

vi.mock("../apps/server/src/security/publicJobId.js", () => ({
  createSignedPublicJobId: vi.fn(() => "job_signed.test_signature"),
}));

const fs = await import("node:fs/promises");
const { getIdempotencyKey } = await import("@tracer/job-store");
const { submitCode, IdempotencyKeyReusedError } = await import(
  "../apps/server/src/services/submitCodeService.js"
);

const mockedGetIdempotencyKey = vi.mocked(getIdempotencyKey);
const mockedMkdir = vi.mocked(fs.default.mkdir);
const mockedWriteFile = vi.mocked(fs.default.writeFile);
const mockedRename = vi.mocked(fs.default.rename);

function computeFingerprint(language: string, code: string, input: unknown): string {
  const serialized = JSON.stringify({ language, code, input });
  return crypto.createHash("sha256").update(serialized, "utf8").digest("hex");
}

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  idempotencyStore.reset();

  mockClient.query.mockImplementation(async (query: string, params?: any[]) => {
    if (query === "BEGIN" || query === "COMMIT" || query === "ROLLBACK") {
      return { rows: [] };
    }

    if (typeof query === "string" && query.includes("pg_advisory_xact_lock")) {
      return { rows: [{}] };
    }

    if (
      typeof query === "string" &&
      query.includes("SELECT") &&
      query.includes("idempotency_keys")
    ) {
      const key = params?.[0];
      const record = idempotencyStore.records.get(key);
      return { rows: record ? [record] : [] };
    }

    if (
      typeof query === "string" &&
      query.includes("INSERT INTO idempotency_keys")
    ) {
      const [key, jobId, fingerprint, payload] = params || [];
      const record = {
        idempotency_key: key,
        job_id: jobId,
        request_fingerprint: fingerprint,
        response_payload: JSON.parse(payload),
      };
      idempotencyStore.records.set(key, record);
      return { rows: [record] };
    }

    if (typeof query === "string" && query.includes("INSERT INTO jobs")) {
      const [jobId, publicJobId, language, status, origObj, inputObj, expiresAt] =
        params || [];
      return {
        rows: [
          {
            job_id: jobId,
            public_job_id: publicJobId,
            language,
            status,
            original_code_object_id: origObj,
            input_object_id: inputObj,
            expires_at:
              expiresAt instanceof Date
                ? expiresAt
                : new Date("2026-07-27T06:00:00.000Z"),
            created_at: new Date("2026-07-27T00:00:00.000Z"),
            updated_at: new Date("2026-07-27T00:00:00.000Z"),
          },
        ],
      };
    }

    return { rows: [] };
  });
});

describe("submitCode service with idempotency", () => {
  const REQUEST_BODY = {
    language: "cpp",
    code: "int main() { return 0; }",
    input: [1, 2, 3],
  };

  it("returns statusCode 202 for first submission with an idempotency key", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-27T00:00:00.000Z"));

    mockedGetIdempotencyKey.mockResolvedValue(null);

    const result = await submitCode(REQUEST_BODY, "key-first");

    expect(result.statusCode).toBe(202);
    expect(result.response).toEqual(
      expect.objectContaining({
        job_id: expect.any(String),
        status: "ready_s1",
        status_url: expect.stringContaining("/v1/jobs/"),
        result_url: expect.stringContaining("/result"),
        expires_at: expect.any(String),
      }),
    );
  });

  it("creates artifacts on first submission with idempotency key", async () => {
    mockedGetIdempotencyKey.mockResolvedValue(null);

    await submitCode(REQUEST_BODY, "key-artifacts");

    expect(mockedMkdir).toHaveBeenCalled();
    expect(mockedWriteFile).toHaveBeenCalledWith(
      expect.stringContaining("original.cpp"),
      expect.any(String),
      "utf8",
    );
    expect(mockedWriteFile).toHaveBeenCalledWith(
      expect.stringContaining("input.txt"),
      expect.any(String),
      "utf8",
    );
  });

  it("publishes one Kafka message on first submission", async () => {
    mockedGetIdempotencyKey.mockResolvedValue(null);

    await submitCode(REQUEST_BODY, "key-kafka");

    expect(producerMock.publishTraceJobRequested).toHaveBeenCalledTimes(1);
    expect(producerMock.publishTraceJobRequested).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: expect.any(String),
        stage: "s1",
        attempt: 1,
      }),
    );
  });

  it("returns statusCode 200 for retry with same key and identical payload", async () => {
    const fingerprint = computeFingerprint("cpp", REQUEST_BODY.code, REQUEST_BODY.input);
    const cachedResponse = {
      job_id: "job_signed.original",
      status: "ready_s1",
      status_url: "/v1/jobs/job_signed.original",
      result_url: "/v1/jobs/job_signed.original/result",
      expires_at: "2026-07-27T06:00:00.000Z",
    };

    mockedGetIdempotencyKey.mockResolvedValue({
      idempotencyKey: "key-dup",
      jobId: "original-job-id",
      requestFingerprint: fingerprint,
      responsePayload: cachedResponse,
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    const result = await submitCode(REQUEST_BODY, "key-dup");

    expect(result.statusCode).toBe(200);
    expect(result.response).toEqual(cachedResponse);
  });

  it("returns the original response fields without regenerating them", async () => {
    const fingerprint = computeFingerprint("cpp", REQUEST_BODY.code, REQUEST_BODY.input);
    const originalResponse = {
      job_id: "job_signed.specific_original",
      status: "ready_s1",
      status_url: "/v1/jobs/job_signed.specific_original",
      result_url: "/v1/jobs/job_signed.specific_original/result",
      expires_at: "2026-07-27T06:00:00.000Z",
    };

    mockedGetIdempotencyKey.mockResolvedValue({
      idempotencyKey: "key-original",
      jobId: "some-job-id",
      requestFingerprint: fingerprint,
      responsePayload: originalResponse,
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    const result = await submitCode(REQUEST_BODY, "key-original");

    expect(result.response.job_id).toBe("job_signed.specific_original");
    expect(result.response.expires_at).toBe("2026-07-27T06:00:00.000Z");
    expect(result.response.status_url).toBe("/v1/jobs/job_signed.specific_original");
    expect(result.response.result_url).toBe(
      "/v1/jobs/job_signed.specific_original/result",
    );
  });

  it("does not write artifacts on duplicate submission", async () => {
    const fingerprint = computeFingerprint("cpp", REQUEST_BODY.code, REQUEST_BODY.input);

    mockedGetIdempotencyKey.mockResolvedValue({
      idempotencyKey: "key-no-artifacts",
      jobId: "existing-job-id",
      requestFingerprint: fingerprint,
      responsePayload: {
        job_id: "job_signed.existing",
        status: "ready_s1",
        status_url: "/v1/jobs/job_signed.existing",
        result_url: "/v1/jobs/job_signed.existing/result",
        expires_at: "2026-07-27T06:00:00.000Z",
      },
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    await submitCode(REQUEST_BODY, "key-no-artifacts");

    expect(mockedMkdir).not.toHaveBeenCalled();
    expect(mockedWriteFile).not.toHaveBeenCalled();
    expect(mockedRename).not.toHaveBeenCalled();
  });

  it("does not publish Kafka messages on duplicate submission", async () => {
    const fingerprint = computeFingerprint("cpp", REQUEST_BODY.code, REQUEST_BODY.input);

    mockedGetIdempotencyKey.mockResolvedValue({
      idempotencyKey: "key-no-kafka",
      jobId: "existing-job-id",
      requestFingerprint: fingerprint,
      responsePayload: {
        job_id: "job_signed.existing",
        status: "ready_s1",
        status_url: "/v1/jobs/job_signed.existing",
        result_url: "/v1/jobs/job_signed.existing/result",
        expires_at: "2026-07-27T06:00:00.000Z",
      },
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    await submitCode(REQUEST_BODY, "key-no-kafka");

    expect(producerMock.publishTraceJobRequested).not.toHaveBeenCalled();
  });

  it("throws IdempotencyKeyReusedError for same key with different payload", async () => {
    mockedGetIdempotencyKey.mockResolvedValue({
      idempotencyKey: "key-mismatch",
      jobId: "original-job-id",
      requestFingerprint: "different-fingerprint-value",
      responsePayload: {
        job_id: "job_signed.original",
        status: "ready_s1",
        status_url: "/v1/jobs/job_signed.original",
        result_url: "/v1/jobs/job_signed.original/result",
        expires_at: "2026-07-27T06:00:00.000Z",
      },
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    await expect(submitCode(REQUEST_BODY, "key-mismatch")).rejects.toThrow(
      IdempotencyKeyReusedError,
    );
  });

  it("does not publish Kafka messages when payload mismatch is detected", async () => {
    mockedGetIdempotencyKey.mockResolvedValue({
      idempotencyKey: "key-mismatch-kafka",
      jobId: "original-job-id",
      requestFingerprint: "different-fingerprint",
      responsePayload: {
        job_id: "job_signed.original",
        status: "ready_s1",
        status_url: "/v1/jobs/job_signed.original",
        result_url: "/v1/jobs/job_signed.original/result",
        expires_at: "2026-07-27T06:00:00.000Z",
      },
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    try {
      await submitCode(REQUEST_BODY, "key-mismatch-kafka");
    } catch {
      // expected
    }

    expect(producerMock.publishTraceJobRequested).not.toHaveBeenCalled();
  });

  it("works normally without an idempotency key", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-27T00:00:00.000Z"));

    const result = await submitCode(REQUEST_BODY);

    expect(result.statusCode).toBe(202);
    expect(result.response.job_id).toBe("job_signed.test_signature");
    expect(mockedGetIdempotencyKey).not.toHaveBeenCalled();
    expect(producerMock.publishTraceJobRequested).toHaveBeenCalledTimes(1);
  });

  it("uses PostgreSQL-backed coordination (not in-memory locks)", async () => {
    mockedGetIdempotencyKey.mockResolvedValue(null);

    await submitCode(REQUEST_BODY, "key-lock-test");

    const queryCalls = mockClient.query.mock.calls;
    const hasAdvisoryLock = queryCalls.some(
      (call: any[]) =>
        typeof call[0] === "string" && call[0].includes("pg_advisory"),
    );
    expect(hasAdvisoryLock).toBe(true);
  });

  it("uses a transaction for idempotent submissions", async () => {
    mockedGetIdempotencyKey.mockResolvedValue(null);

    await submitCode(REQUEST_BODY, "key-txn-test");

    const queryCalls = mockClient.query.mock.calls.map((c: any[]) => c[0]);
    expect(queryCalls).toContain("BEGIN");
    expect(queryCalls).toContain("COMMIT");
  });

  it("publishes Kafka message after transaction commit, not inside it", async () => {
    mockedGetIdempotencyKey.mockResolvedValue(null);

    const callOrder: string[] = [];

    mockClient.query.mockImplementation(async (query: string, params?: any[]) => {
      if (query === "COMMIT") {
        callOrder.push("COMMIT");
        return { rows: [] };
      }

      if (query === "BEGIN" || query === "ROLLBACK") {
        return { rows: [] };
      }

      if (typeof query === "string" && query.includes("pg_advisory_xact_lock")) {
        return { rows: [{}] };
      }

      if (typeof query === "string" && query.includes("SELECT") && query.includes("idempotency_keys")) {
        return { rows: [] };
      }

      if (typeof query === "string" && query.includes("INSERT INTO idempotency_keys")) {
        return { rows: [{}] };
      }

      if (typeof query === "string" && query.includes("INSERT INTO jobs")) {
        const [jobId, publicJobId] = params || [];
        return {
          rows: [
            {
              job_id: jobId,
              public_job_id: publicJobId,
              language: "cpp",
              status: "ready_s1",
              expires_at: new Date("2026-07-27T06:00:00.000Z"),
              created_at: new Date("2026-07-27T00:00:00.000Z"),
              updated_at: new Date("2026-07-27T00:00:00.000Z"),
            },
          ],
        };
      }

      return { rows: [] };
    });

    producerMock.publishTraceJobRequested.mockImplementation(async () => {
      callOrder.push("KAFKA_PUBLISH");
    });

    await submitCode(REQUEST_BODY, "key-kafka-order");

    const commitIdx = callOrder.indexOf("COMMIT");
    const kafkaIdx = callOrder.indexOf("KAFKA_PUBLISH");
    expect(commitIdx).toBeGreaterThanOrEqual(0);
    expect(kafkaIdx).toBeGreaterThanOrEqual(0);
    expect(kafkaIdx).toBeGreaterThan(commitIdx);
  });

  it("uses stable serialization for fingerprinting", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-27T00:00:00.000Z"));

    mockedGetIdempotencyKey.mockResolvedValue(null);

    await submitCode(
      { language: "cpp", code: "int main() {}", input: { a: 1, b: 2 } },
      "key-stable-1",
    );

    const insertCall = mockClient.query.mock.calls.find(
      (call: any[]) =>
        typeof call[0] === "string" && call[0].includes("INSERT INTO idempotency_keys"),
    );

    expect(insertCall).toBeDefined();

    const storedFingerprint = insertCall?.[1]?.[2];
    expect(storedFingerprint).toEqual(expect.any(String));
    expect(storedFingerprint!.length).toBeGreaterThan(0);

    const expectedFingerprint = computeFingerprint("cpp", "int main() {}", {
      a: 1,
      b: 2,
    });
    expect(storedFingerprint).toBe(expectedFingerprint);
  });

  it("compares language, code, and input for fingerprinting", async () => {
    const fp1 = computeFingerprint("cpp", "int main() { return 0; }", [1, 2]);
    const fp2 = computeFingerprint("cpp", "int main() { return 1; }", [1, 2]);
    const fp3 = computeFingerprint("cpp", "int main() { return 0; }", [1, 3]);

    expect(fp1).not.toBe(fp2);
    expect(fp1).not.toBe(fp3);
    expect(fp2).not.toBe(fp3);
  });

  it("idempotency record is stored in same transaction as job insert", async () => {
    mockedGetIdempotencyKey.mockResolvedValue(null);

    await submitCode(REQUEST_BODY, "key-same-txn");

    const queryCalls = mockClient.query.mock.calls.map((c: any[]) =>
      typeof c[0] === "string" ? c[0] : "",
    );

    const beginIdx = queryCalls.findIndex((q) => q === "BEGIN");
    const insertJobIdx = queryCalls.findIndex((q) => q.includes("INSERT INTO jobs"));
    const insertKeyIdx = queryCalls.findIndex((q) =>
      q.includes("INSERT INTO idempotency_keys"),
    );
    const commitIdx = queryCalls.findIndex((q) => q === "COMMIT");

    expect(beginIdx).toBeLessThan(insertJobIdx);
    expect(insertJobIdx).toBeLessThan(insertKeyIdx);
    expect(insertKeyIdx).toBeLessThan(commitIdx);
  });

  it("exports IdempotencyKeyReusedError as a named export", () => {
    expect(IdempotencyKeyReusedError).toBeDefined();
    expect(typeof IdempotencyKeyReusedError).toBe("function");
    expect(new IdempotencyKeyReusedError()).toBeInstanceOf(Error);
  });

  it("does not create additional jobs on duplicate submission", async () => {
    const fingerprint = computeFingerprint("cpp", REQUEST_BODY.code, REQUEST_BODY.input);

    mockedGetIdempotencyKey.mockResolvedValue({
      idempotencyKey: "key-no-dup-job",
      jobId: "existing-job-id",
      requestFingerprint: fingerprint,
      responsePayload: {
        job_id: "job_signed.existing",
        status: "ready_s1",
        status_url: "/v1/jobs/job_signed.existing",
        result_url: "/v1/jobs/job_signed.existing/result",
        expires_at: "2026-07-27T06:00:00.000Z",
      },
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    await submitCode(REQUEST_BODY, "key-no-dup-job");

    const insertJobCalls = mockClient.query.mock.calls.filter(
      (call: any[]) =>
        typeof call[0] === "string" && call[0].includes("INSERT INTO jobs"),
    );
    expect(insertJobCalls).toHaveLength(0);
  });
});
