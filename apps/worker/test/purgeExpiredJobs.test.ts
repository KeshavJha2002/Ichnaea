import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs/promises", () => ({
  default: {
    rm: vi.fn(),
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
  createPostgresPool: vi.fn(() => ({ mockedPool: true, end: vi.fn() })),
  listExpiredJobs: vi.fn(),
  markJobPurged: vi.fn(),
}));

const fs = await import("node:fs/promises");
const { listExpiredJobs, markJobPurged } = await import("@tracer/job-store");
const { purgeExpiredJobs } = await import("../src/cleanup/purgeExpiredJobs.js");

const mockedRm = vi.mocked(fs.default.rm);
const mockedListExpiredJobs = vi.mocked(listExpiredJobs);
const mockedMarkJobPurged = vi.mocked(markJobPurged);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("purgeExpiredJobs", () => {
  it("removes expired job objects and marks jobs purged", async () => {
    const job = {
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp" as const,
      status: "completed" as const,
      originalCodeObjectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/original.cpp",
      inputObjectId: null,
      outputObjectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced-run",
      error: null,
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:01:00.000Z"),
    };
    mockedListExpiredJobs.mockResolvedValue([job]);
    mockedMarkJobPurged.mockResolvedValue({ ...job, status: "purged" });

    await expect(
      purgeExpiredJobs({
        pool: { mockedPool: true } as never,
        now: new Date("2026-07-27T07:00:00.000Z"),
        limit: 10,
      }),
    ).resolves.toEqual({
      scanned: 1,
      purged: 1,
      failed: [],
    });

    expect(mockedListExpiredJobs).toHaveBeenCalledWith(
      { mockedPool: true },
      {
        now: new Date("2026-07-27T07:00:00.000Z"),
        limit: 10,
      },
    );
    expect(mockedRm).toHaveBeenCalledWith(
      expect.stringMatching(/\.runtime\/objects\/91f98928-bc3e-4235-a6df-57ff3b4f533e$/u),
      { recursive: true, force: true },
    );
    expect(mockedMarkJobPurged).toHaveBeenCalledWith(
      { mockedPool: true },
      { jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e" },
    );
  });

  it("reports failed purges without marking the job purged", async () => {
    const job = {
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp" as const,
      status: "completed" as const,
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: null,
      error: null,
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:01:00.000Z"),
    };
    mockedListExpiredJobs.mockResolvedValue([job]);
    mockedRm.mockRejectedValue(new Error("permission denied"));

    await expect(
      purgeExpiredJobs({
        pool: { mockedPool: true } as never,
      }),
    ).resolves.toEqual({
      scanned: 1,
      purged: 0,
      failed: [
        {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          error: "permission denied",
        },
      ],
    });

    expect(mockedMarkJobPurged).not.toHaveBeenCalled();
  });
});
