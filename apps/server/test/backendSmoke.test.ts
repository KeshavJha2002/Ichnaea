import fs from "node:fs/promises";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const shouldRun = process.env.RUN_BACKEND_SMOKE === "1";

process.env.PUBLIC_JOB_ID_SECRET ??= "test-public-job-id-secret";
process.env.RUNTIME_OBJECT_ROOT ??= ".runtime/test-smoke-objects";

describe.skipIf(!shouldRun)("backend submit smoke", () => {
  let createServer: typeof import("../src/http/createServer.js").createServer;
  let createPostgresPool: typeof import("@tracer/job-store").createPostgresPool;
  let getJobBySignedPublicId: typeof import("@tracer/job-store").getJobBySignedPublicId;
  let runMigrations: typeof import("@tracer/job-store").runMigrations;
  let stopSubmitCodeService: typeof import("../src/services/submitCodeService.js").stopSubmitCodeService;
  let pool: ReturnType<typeof createPostgresPool>;

  beforeAll(async () => {
    ({ createServer } = await import("../src/http/createServer.js"));
    ({ createPostgresPool, getJobBySignedPublicId, runMigrations } = await import(
      "@tracer/job-store"
    ));
    ({ stopSubmitCodeService } = await import("../src/services/submitCodeService.js"));

    pool = createPostgresPool();
    await runMigrations(pool);
    await fs.rm(process.env.RUNTIME_OBJECT_ROOT!, { recursive: true, force: true });
  }, 30000);

  afterAll(async () => {
    await pool?.end();
    await stopSubmitCodeService?.();
  });

  it("accepts code, writes the source object, stores a ready_s1 job, and publishes S1", async () => {
    const server = createServer({ logger: false });

    try {
      const response = await server.inject({
        method: "POST",
        url: "/v1/submitCode",
        payload: {
          language: "cpp",
          code: "int main() { return 0; }",
          input: null,
        },
      });

      expect(response.statusCode).toBe(202);
      const body = response.json() as {
        job_id: string;
        status: string;
        status_url: string;
        events_url: string;
      };

      expect(body.status).toBe("ready_s1");
      expect(body.status_url).toBe(`/v1/jobs/${body.job_id}`);
      expect(body.events_url).toBe(`/v1/jobs/${body.job_id}/events`);

      const job = await getJobBySignedPublicId(pool, body.job_id);
      expect(job).toMatchObject({
        signedPublicJobId: body.job_id,
        language: "cpp",
        status: "ready_s1",
      });
      expect(job?.originalCodeObjectId).toMatch(/^[0-9a-f-]+\/original\.cpp$/u);

      const sourcePath = path.join(
        process.env.RUNTIME_OBJECT_ROOT!,
        job!.originalCodeObjectId!,
      );
      await expect(fs.readFile(sourcePath, "utf8")).resolves.toBe(
        "int main() { return 0; }",
      );

      await pool.query("DELETE FROM jobs WHERE public_job_id = $1", [body.job_id]);
    } finally {
      await server.close();
    }
  });
});
