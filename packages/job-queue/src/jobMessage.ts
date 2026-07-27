export const KAFKA_JOB_MESSAGE_SCHEMA_VERSION = 1;

export const JOB_QUEUE_STAGES = ["s1", "s2"] as const;
export type JobQueueStage = (typeof JOB_QUEUE_STAGES)[number];

export const JOB_QUEUE_MESSAGE_TYPES = ["trace_job_requested"] as const;
export type JobQueueMessageType = (typeof JOB_QUEUE_MESSAGE_TYPES)[number];

export type TraceJobRequestedMessage = {
  schemaVersion: typeof KAFKA_JOB_MESSAGE_SCHEMA_VERSION;
  messageType: "trace_job_requested";
  jobId: string;
  stage: JobQueueStage;
  attempt: number;
  createdAt: string;
};

export type JobQueueMessage = TraceJobRequestedMessage;

export const traceJobRequestedJsonSchema = {
  $id: "tracer.kafka.trace_job_requested.v1",
  type: "object",
  additionalProperties: false,
  required: ["schemaVersion", "messageType", "jobId", "stage", "attempt", "createdAt"],
  properties: {
    schemaVersion: { const: KAFKA_JOB_MESSAGE_SCHEMA_VERSION },
    messageType: { const: "trace_job_requested" },
    jobId: { type: "string", format: "uuid" },
    stage: { enum: JOB_QUEUE_STAGES },
    attempt: { type: "integer", minimum: 1 },
    createdAt: { type: "string", format: "date-time" },
  },
} as const;

export function createTraceJobRequestedMessage(input: {
  jobId: string;
  stage: JobQueueStage;
  attempt: number;
  createdAt?: Date;
}): TraceJobRequestedMessage {
  return {
    schemaVersion: KAFKA_JOB_MESSAGE_SCHEMA_VERSION,
    messageType: "trace_job_requested",
    jobId: input.jobId,
    stage: input.stage,
    attempt: input.attempt,
    createdAt: (input.createdAt ?? new Date()).toISOString(),
  };
}

export function serializeJobQueueMessage(message: JobQueueMessage): string {
  assertJobQueueMessage(message);
  return JSON.stringify(message);
}

export function parseJobQueueMessage(raw: Buffer | string): JobQueueMessage {
  const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : raw;
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("invalid job queue message: body must be valid JSON");
  }

  assertJobQueueMessage(parsed);
  return parsed;
}

export function assertJobQueueMessage(value: unknown): asserts value is JobQueueMessage {
  if (!isRecord(value)) {
    throw new Error("invalid job queue message: body must be an object");
  }

  if (value.schemaVersion !== KAFKA_JOB_MESSAGE_SCHEMA_VERSION) {
    throw new Error("invalid job queue message: unsupported schemaVersion");
  }

  if (value.messageType !== "trace_job_requested") {
    throw new Error("invalid job queue message: unsupported messageType");
  }

  if (typeof value.jobId !== "string" || !isUuid(value.jobId)) {
    throw new Error("invalid job queue message: jobId must be a UUID");
  }

  if (!JOB_QUEUE_STAGES.includes(value.stage as JobQueueStage)) {
    throw new Error("invalid job queue message: stage must be s1 or s2");
  }

  const attempt = value.attempt;
  if (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 1) {
    throw new Error("invalid job queue message: attempt must be a positive integer");
  }

  if (typeof value.createdAt !== "string" || Number.isNaN(Date.parse(value.createdAt))) {
    throw new Error("invalid job queue message: createdAt must be an ISO date string");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
    value,
  );
}
