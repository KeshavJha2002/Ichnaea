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
const { readJobEventSnapshot } = await import("../src/services/jobEventsService.js");

const mockedGetJobBySignedPublicId = vi.mocked(getJobBySignedPublicId);
const mockedVerifySignedPublicJobId = vi.mocked(verifySignedPublicJobId);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("readJobEventSnapshot", () => {
  it("emits stage one failed for S1 code errors", async () => {
    mockedVerifySignedPublicJobId.mockReturnValue(true);
    mockedGetJobBySignedPublicId.mockResolvedValue({
      jobId: "internal-job-id",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp",
      status: "code_error_s1",
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: null,
      error: { message: "compile failed" },
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:01:00.000Z"),
    });

    await expect(
      readJobEventSnapshot("job_signed.public_signature", "running_s1"),
    ).resolves.toEqual({
      job: expect.objectContaining({ status: "code_error_s1" }),
      terminal: true,
      events: [
        {
          event: "job_status_changed",
          data: {
            job_id: "job_signed.public_signature",
            status: "code_error_s1",
            updated_at: "2026-07-27T00:01:00.000Z",
          },
        },
        {
          event: "stage_one_failed",
          data: {
            job_id: "job_signed.public_signature",
            status: "code_error_s1",
            error: { message: "compile failed" },
          },
        },
      ],
    });
  });

  it("emits stage one completed for ready_s2", async () => {
    mockedVerifySignedPublicJobId.mockReturnValue(true);
    mockedGetJobBySignedPublicId.mockResolvedValue({
      jobId: "internal-job-id",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp",
      status: "ready_s2",
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: null,
      error: null,
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:01:00.000Z"),
    });

    const snapshot = await readJobEventSnapshot("job_signed.public_signature", "running_s1");

    expect(snapshot.terminal).toBe(false);
    expect(snapshot.events).toContainEqual({
      event: "stage_one_completed",
      data: {
        job_id: "job_signed.public_signature",
        status: "ready_s2",
      },
    });
  });

  it("emits completed artifacts for finished S2", async () => {
    mockedVerifySignedPublicJobId.mockReturnValue(true);
    mockedGetJobBySignedPublicId.mockResolvedValue({
      jobId: "internal-job-id",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp",
      status: "completed",
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: "objects/output",
      error: null,
      artifactManifest: {
        jobId: "internal-job-id",
        createdAt: "2026-07-27T00:01:00.000Z",
        artifacts: [
          { kind: "static_json", objectId: "objects/static.json" },
          { kind: "trace_jsonl", objectId: "objects/trace.jsonl" },
        ],
      },
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:02:00.000Z"),
    });

    const snapshot = await readJobEventSnapshot("job_signed.public_signature", "running_s2");

    expect(snapshot.terminal).toBe(true);
    expect(snapshot.events).toContainEqual({
      event: "execution_completed",
      data: {
        job_id: "job_signed.public_signature",
        status: "completed",
        static_json_object_id: "objects/static.json",
        trace_jsonl_object_id: "objects/trace.jsonl",
        artifacts: [
          { kind: "static_json", objectId: "objects/static.json" },
          { kind: "trace_jsonl", objectId: "objects/trace.jsonl" },
        ],
      },
    });
  });
});
