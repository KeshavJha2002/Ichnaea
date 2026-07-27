import {
  createKafkaJobConsumer,
  type JobQueueMessage,
  type JobQueueMessageMetadata,
} from "@tracer/job-queue";

import { runStage } from "./stageRunner.js";
import { loadWorkerConfig } from "../config/workerConfig.js";
import { runStageOne } from "../stages/stageOneValidation.js";
import { runStageTwo } from "../stages/stageTwoTracing.js";

export async function runWorkerLoop(): Promise<void> {
  const config = loadWorkerConfig();
  const consumer = createKafkaJobConsumer({
    groupId: config.jobQueueGroupId,
    fromBeginning: true,
    eachMessage: handleJobMessage,
    onInvalidMessage: (error, metadata) => {
      console.error("job processing failed", {
        error: error.message,
        topic: metadata.topic,
        partition: metadata.partition,
        offset: metadata.offset,
      });
    },
  });

  let connected = false;
  let retryAttempt = 0;

  while (!connected) {
    try {
      await consumer.start();
      connected = true;
    } catch (error) {
      retryAttempt += 1;
      const retryDelayMs = Math.min(1000 * 2 ** (retryAttempt - 1), 10000);
      console.error("worker Kafka connection failed; retrying", {
        attempt: retryAttempt,
        retryDelayMs,
        error: error instanceof Error ? error.message : String(error),
      });
      await sleep(retryDelayMs);
    }
  }

  await waitForShutdown(async () => {
    await consumer.stop();
  });
}

async function sleep(durationMs: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, durationMs);
  });
}

async function handleJobMessage(
  message: JobQueueMessage,
  metadata: JobQueueMessageMetadata,
): Promise<void> {
  if (message.stage !== "s1" && message.stage !== "s2") {
    console.warn("skipping unsupported worker stage", {
      jobId: message.jobId,
      stage: message.stage,
      topic: metadata.topic,
      partition: metadata.partition,
      offset: metadata.offset,
    });
    return;
  }

  if (message.stage === "s2") {
    await handleStageTwoMessage(message, metadata);
    return;
  }

  const result = await runStage(
    {
      jobId: message.jobId,
      stageName: "s1",
      attempt: message.attempt,
    },
    runStageOne,
  );

  if (!result.ok) {
    console.error("stage one failed", {
      jobId: message.jobId,
      status: result.status,
      retryable: result.retryable,
      error: result.error,
    });
    throw new Error(result.error);
  }

  if ("skipped" in result) {
    console.info("stage one skipped", {
      jobId: message.jobId,
      reason: result.reason,
      topic: metadata.topic,
      partition: metadata.partition,
      offset: metadata.offset,
    });
    return;
  }

  if ("retryScheduled" in result) {
    console.info("stage one retry scheduled", {
      jobId: message.jobId,
      attempt: result.attempt,
      topic: metadata.topic,
      partition: metadata.partition,
      offset: metadata.offset,
    });
    return;
  }

  console.info("stage one completed", {
    jobId: message.jobId,
    nextStatus: result.nextStatus,
    artifacts: result.artifacts,
  });
}

async function handleStageTwoMessage(
  message: JobQueueMessage,
  metadata: JobQueueMessageMetadata,
): Promise<void> {
  const result = await runStage(
    {
      jobId: message.jobId,
      stageName: "s2",
      attempt: message.attempt,
    },
    runStageTwo,
  );

  if (!result.ok) {
    console.error("stage two failed", {
      jobId: message.jobId,
      status: result.status,
      retryable: result.retryable,
      error: result.error,
      topic: metadata.topic,
      partition: metadata.partition,
      offset: metadata.offset,
    });
    throw new Error(result.error);
  }

  if ("skipped" in result) {
    console.info("stage two skipped", {
      jobId: message.jobId,
      reason: result.reason,
      topic: metadata.topic,
      partition: metadata.partition,
      offset: metadata.offset,
    });
    return;
  }

  if ("retryScheduled" in result) {
    console.info("stage two retry scheduled", {
      jobId: message.jobId,
      attempt: result.attempt,
      topic: metadata.topic,
      partition: metadata.partition,
      offset: metadata.offset,
    });
    return;
  }

  console.info("stage two completed", {
    jobId: message.jobId,
    nextStatus: result.nextStatus,
    artifacts: result.artifacts,
    topic: metadata.topic,
    partition: metadata.partition,
    offset: metadata.offset,
  });
}

async function waitForShutdown(onShutdown: () => Promise<void>): Promise<void> {
  let isShuttingDown = false;

  await new Promise<void>((resolve) => {
    const shutdown = (): void => {
      if (isShuttingDown) {
        return;
      }

      isShuttingDown = true;
      resolve();
    };

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });

  await onShutdown();
}
