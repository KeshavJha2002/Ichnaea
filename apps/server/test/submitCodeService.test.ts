import { beforeEach, describe, expect, it, vi } from "vitest";

const producerMock = vi.hoisted(() => ({
  publishTraceJobRequested: vi.fn(),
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

const mockClient = {
  query: vi.fn(),
  release: vi.fn(),
};

vi.mock("@tracer/job-store", () => ({
  createJob: vi.fn(),
  createIdempotencyKey: vi.fn(),
  getIdempotencyKey: vi.fn(),
  createPostgresPool: vi.fn(() => ({
    connect: vi.fn(() => Promise.resolve(mockClient)),
    end: vi.fn(),
  })),
}));

vi.mock("@tracer/job-queue", () => ({
  createKafkaJobProducer: vi.fn(() => producerMock),
}));

vi.mock("../src/security/publicJobId.js", () => ({
  createSignedPublicJobId: vi.fn(() => "job_signed.public_signature"),
}));

const fs = await import("node:fs/promises");
const { createJob } = await import("@tracer/job-store");
const { submitCode } = await import("../src/services/submitCodeService.js");

const mockedCreateJob = vi.mocked(createJob);
const mockedMkdir = vi.mocked(fs.default.mkdir);
const mockedRename = vi.mocked(fs.default.rename);
const mockedWriteFile = vi.mocked(fs.default.writeFile);

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  
  mockClient.query.mockImplementation(async (query: string, params?: any[]) => {
    if (query === "BEGIN" || query === "COMMIT" || query === "ROLLBACK") {
      return { rows: [] };
    }
    
    if (query.includes("INSERT INTO jobs")) {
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
});

describe("submitCode", () => {
  it("creates a ready_s1 job row and returns signed public job id", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-27T00:00:00.000Z"));

    mockedCreateJob.mockResolvedValue({
      jobId: "internal-job-id",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp",
      status: "ready_s1",
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: null,
      error: null,
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    await expect(
      submitCode({
        language: "cpp",
        code: "int main() { return 0; }",
        input: [3, 1, 5, 8],
      }),
    ).resolves.toEqual({
      response: {
        job_id: "job_signed.public_signature",
        status: "ready_s1",
        status_url: "/v1/jobs/job_signed.public_signature",
        result_url: "/v1/jobs/job_signed.public_signature/result",
        expires_at: "2026-07-27T06:00:00.000Z",
      },
      statusCode: 202,
    });

    const insertJobCall = mockClient.query.mock.calls.find(
      (call: any[]) => call[0]?.includes && call[0].includes("INSERT INTO jobs"),
    );
    expect(insertJobCall).toBeDefined();
    expect(insertJobCall?.[1]).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^[0-9a-f-]{36}$/),
        "job_signed.public_signature",
        "cpp",
        "ready_s1",
        expect.stringMatching(/^[0-9a-f-]+\/original\.cpp$/u),
        expect.stringMatching(/^[0-9a-f-]+\/input\.txt$/u),
        new Date("2026-07-27T06:00:00.000Z"),
      ]),
    );
    expect(mockedMkdir).toHaveBeenCalledWith(
      expect.stringMatching(/\.runtime\/objects\/[0-9a-f-]+$/u),
      { recursive: true },
    );
    expect(mockedWriteFile).toHaveBeenCalledWith(
      expect.stringContaining("original.cpp"),
      "int main() { return 0; }",
      "utf8",
    );
    expect(mockedWriteFile).toHaveBeenCalledWith(
      expect.stringContaining("input.txt"),
      "[3,1,5,8]\n",
      "utf8",
    );
    expect(mockedRename).toHaveBeenCalledWith(
      expect.stringContaining("original.cpp"),
      expect.stringMatching(/\.runtime\/objects\/[0-9a-f-]+\/original\.cpp$/u),
    );
    expect(producerMock.publishTraceJobRequested).toHaveBeenCalledWith({
      jobId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      stage: "s1",
      attempt: 1,
    });
  });
});
