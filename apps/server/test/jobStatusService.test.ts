import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tracer/job-store", () => ({
  createPostgresPool: vi.fn(() => ({ mockedPool: true })),
  getJobBySignedPublicId: vi.fn(),
}));

vi.mock("../src/security/publicJobId.js", () => ({
  verifySignedPublicJobId: vi.fn(),
}));

const { getJobBySignedPublicId } = await import("@tracer/job-store");
const { verifySignedPublicJobId } = await import("../src/security/publicJobId.js");
const { getJobStatus } = await import("../src/services/jobStatusService.js");

const mockedGetJobBySignedPublicId = vi.mocked(getJobBySignedPublicId);
const mockedVerifySignedPublicJobId = vi.mocked(verifySignedPublicJobId);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getJobStatus", () => {
  it("rejects invalid signed job ids before reading the db", async () => {
    mockedVerifySignedPublicJobId.mockReturnValue(false);

    await expect(getJobStatus("invalid")).rejects.toThrow("invalid signed job id");

    expect(mockedGetJobBySignedPublicId).not.toHaveBeenCalled();
  });

  it("returns job status for a valid signed public job id", async () => {
    mockedVerifySignedPublicJobId.mockReturnValue(true);
    mockedGetJobBySignedPublicId.mockResolvedValue({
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

    await expect(getJobStatus("job_signed.public_signature")).resolves.toEqual({
      job_id: "job_signed.public_signature",
      status: "ready_s1",
    });

    expect(mockedGetJobBySignedPublicId).toHaveBeenCalledWith(
      { mockedPool: true },
      "job_signed.public_signature",
    );
  });

  it("rejects missing jobs", async () => {
    mockedVerifySignedPublicJobId.mockReturnValue(true);
    mockedGetJobBySignedPublicId.mockResolvedValue(null);

    await expect(getJobStatus("job_signed.public_signature")).rejects.toThrow("job not found");
  });
});
