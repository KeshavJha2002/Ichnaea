import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JobRecord } from "@tracer/job-store";

vi.mock("@tracer/job-store", () => ({
  createPostgresPool: vi.fn(() => ({ mockedPool: true })),
  getJobBySignedPublicId: vi.fn(),
}));

vi.mock("../src/security/publicJobId.js", () => ({
  verifySignedPublicJobId: vi.fn(),
}));

vi.mock("../src/services/jobArtifactService.js", () => ({
  readJobArtifact: vi.fn(),
}));

const { getJobBySignedPublicId } = await import("@tracer/job-store");
const { verifySignedPublicJobId } = await import("../src/security/publicJobId.js");
const { readJobArtifact } = await import("../src/services/jobArtifactService.js");
const { getJobResult } = await import("../src/services/jobResultService.js");

const mockedGetJobBySignedPublicId = vi.mocked(getJobBySignedPublicId);
const mockedVerifySignedPublicJobId = vi.mocked(verifySignedPublicJobId);
const mockedReadJobArtifact = vi.mocked(readJobArtifact);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getJobResult", () => {
  it("returns a non-terminal status while the job is still running", async () => {
    mockedVerifySignedPublicJobId.mockReturnValue(true);
    mockedGetJobBySignedPublicId.mockResolvedValue(makeJob({ status: "running_s1" }));

    await expect(getJobResult("job_signed.public_signature")).resolves.toEqual({
      job_id: "job_signed.public_signature",
      status: "running_s1",
      terminal: false,
    });
  });

  it("returns terminal errors without artifact reads", async () => {
    mockedVerifySignedPublicJobId.mockReturnValue(true);
    mockedGetJobBySignedPublicId.mockResolvedValue(makeJob({
      status: "code_error_s1",
      error: { message: "compile failed" },
    }));

    await expect(getJobResult("job_signed.public_signature")).resolves.toEqual({
      job_id: "job_signed.public_signature",
      status: "code_error_s1",
      terminal: true,
      error: { message: "compile failed" },
    });
    expect(mockedReadJobArtifact).not.toHaveBeenCalled();
  });

  it("returns completed static json and trace jsonl in one response", async () => {
    mockedVerifySignedPublicJobId.mockReturnValue(true);
    mockedGetJobBySignedPublicId.mockResolvedValue(makeJob({ status: "completed" }));
    mockedReadJobArtifact
      .mockResolvedValueOnce({
        objectId: "objects/static.json",
        contentType: "application/json",
        body: Buffer.from("{\"schemaVersion\":1}\n"),
      })
      .mockResolvedValueOnce({
        objectId: "objects/trace.jsonl",
        contentType: "application/x-ndjson",
        body: Buffer.from("{\"sequence\":1,\"event\":\"trace_start\"}\n"),
      })
      .mockResolvedValueOnce({
        objectId: "objects/static-tree.svg",
        contentType: "image/svg+xml",
        body: Buffer.from("<svg></svg>\n"),
      });

    await expect(getJobResult("job_signed.public_signature")).resolves.toEqual({
      job_id: "job_signed.public_signature",
      status: "completed",
      terminal: true,
      static_json: "{\"schemaVersion\":1}\n",
      trace_jsonl: "{\"sequence\":1,\"event\":\"trace_start\"}\n",
      static_tree_svg: "<svg></svg>\n",
    });
    expect(mockedReadJobArtifact).toHaveBeenCalledWith("job_signed.public_signature", "static_json");
    expect(mockedReadJobArtifact).toHaveBeenCalledWith("job_signed.public_signature", "trace_jsonl");
    expect(mockedReadJobArtifact).toHaveBeenCalledWith("job_signed.public_signature", "static_tree_svg");
  });

  it("rejects invalid signed job ids", async () => {
    mockedVerifySignedPublicJobId.mockReturnValue(false);

    await expect(getJobResult("job_bad")).rejects.toThrow("invalid signed job id");
  });
});

function makeJob(overrides: Partial<JobRecord> = {}): JobRecord {
  return {
    jobId: "internal-job-id",
    signedPublicJobId: "job_signed.public_signature",
    language: "cpp" as const,
    status: "ready_s1",
    originalCodeObjectId: null,
    inputObjectId: null,
    outputObjectId: null,
    error: null,
    artifactManifest: null,
    expiresAt: new Date("2026-07-27T06:00:00.000Z"),
    createdAt: new Date("2026-07-27T00:00:00.000Z"),
    updatedAt: new Date("2026-07-27T00:01:00.000Z"),
    ...overrides,
  };
}
