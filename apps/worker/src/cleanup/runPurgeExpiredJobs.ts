import { purgeExpiredJobs } from "./purgeExpiredJobs.js";

const result = await purgeExpiredJobs({
  limit: Number(process.env.PURGE_EXPIRED_JOBS_LIMIT ?? 100),
});

console.info("expired job purge completed", result);

if (result.failed.length > 0) {
  process.exitCode = 1;
}
