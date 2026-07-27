import type { FastifyReply, FastifyRequest } from "fastify";

import { readJobEventSnapshot } from "../services/jobEventsService.js";
import { writeSseEvent } from "../sse/jobEvents.js";

type JobEventsParams = {
  signedJobId: string;
};

const POLL_INTERVAL_MS = 1000;

export async function handleJobEvents(
  request: FastifyRequest<{ Params: JobEventsParams }>,
  reply: FastifyReply,
): Promise<void> {
  let lastStatus: string | undefined;

  try {
    const initialSnapshot = await readJobEventSnapshot(request.params.signedJobId);
    lastStatus = initialSnapshot.job.status;

    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });

    writeSseEvent(reply, "connected", {
      job_id: initialSnapshot.job.signedPublicJobId,
      status: initialSnapshot.job.status,
    });

    for (const event of initialSnapshot.events) {
      writeSseEvent(reply, event.event, event.data);
    }

    if (initialSnapshot.terminal) {
      reply.raw.end();
      return;
    }
  } catch (error) {
    await reply.code(404).send({
      error: {
        code: "job_not_found",
        message: error instanceof Error ? error.message : "job not found",
      },
    });
    return;
  }

  while (!reply.raw.destroyed) {
    await sleep(POLL_INTERVAL_MS);

    let snapshot: Awaited<ReturnType<typeof readJobEventSnapshot>>;
    try {
      snapshot = await readJobEventSnapshot(request.params.signedJobId, lastStatus);
    } catch (error) {
      writeSseEvent(reply, "stream_error", {
        message: error instanceof Error ? error.message : "failed to read job events",
      });
      reply.raw.end();
      return;
    }

    for (const event of snapshot.events) {
      writeSseEvent(reply, event.event, event.data);
    }

    lastStatus = snapshot.job.status;

    if (snapshot.terminal) {
      reply.raw.end();
      return;
    }
  }
}

async function sleep(durationMs: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, durationMs);
  });
}
