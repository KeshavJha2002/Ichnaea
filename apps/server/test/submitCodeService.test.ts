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

vi.mock("@tracer/job-store", () => ({
  createJob: vi.fn(),
  createPostgresPool: vi.fn(() => ({ mockedPool: true })),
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
      job_id: "job_signed.public_signature",
      status: "ready_s1",
      status_url: "/v1/jobs/job_signed.public_signature",
      result_url: "/v1/jobs/job_signed.public_signature/result",
      expires_at: "2026-07-27T06:00:00.000Z",
    });

    expect(mockedCreateJob).toHaveBeenCalledWith(
      { mockedPool: true },
      expect.objectContaining({
        signedPublicJobId: "job_signed.public_signature",
        language: "cpp",
        status: "ready_s1",
        originalCodeObjectId: expect.stringMatching(/^[0-9a-f-]+\/original\.cpp$/u),
        inputObjectId: expect.stringMatching(/^[0-9a-f-]+\/input\.txt$/u),
        expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      }),
    );
    expect(mockedCreateJob.mock.calls[0]?.[1].jobId).toEqual(expect.any(String));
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
      jobId: "internal-job-id",
      stage: "s1",
      attempt: 1,
    });
  });
});
