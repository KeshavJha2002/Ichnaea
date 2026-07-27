import { loadKafkaConfig, type KafkaConfig } from "@tracer/config";
import {
  Kafka,
  logLevel,
  Partitioners,
  type Consumer,
  type EachMessagePayload,
  type Producer,
} from "kafkajs";

import {
  createTraceJobRequestedMessage,
  parseJobQueueMessage,
  serializeJobQueueMessage,
  type JobQueueMessage,
  type JobQueueStage,
} from "./jobMessage.js";

export type JobQueueMessageMetadata = {
  topic: string;
  partition: number;
  offset: string;
  key: string | null;
  timestamp: string;
};

export type JobQueueMessageHandler = (
  message: JobQueueMessage,
  metadata: JobQueueMessageMetadata,
) => Promise<void>;

export type InvalidJobQueueMessageHandler = (
  error: Error,
  metadata: JobQueueMessageMetadata,
) => Promise<void> | void;

export type KafkaJobConsumer = {
  start: () => Promise<void>;
  stop: () => Promise<void>;
};

export type KafkaJobProducer = {
  publishTraceJobRequested: (input: {
    jobId: string;
    stage: JobQueueStage;
    attempt: number;
    createdAt?: Date;
  }) => Promise<void>;
  stop: () => Promise<void>;
};

export type KafkaJobConsumerOptions = {
  config?: KafkaConfig;
  groupId?: string;
  consumer?: Pick<Consumer, "connect" | "subscribe" | "run" | "disconnect">;
  fromBeginning?: boolean;
  eachMessage: JobQueueMessageHandler;
  onInvalidMessage?: InvalidJobQueueMessageHandler;
};

export type KafkaJobProducerOptions = {
  config?: KafkaConfig;
  producer?: Pick<Producer, "connect" | "send" | "disconnect">;
};

export function createKafkaJobProducer(
  options: KafkaJobProducerOptions = {},
): KafkaJobProducer {
  const config = options.config ?? loadKafkaConfig();
  const producer =
    options.producer ??
    new Kafka({
      clientId: config.clientId,
      brokers: config.brokers,
      logLevel: logLevel.WARN,
    }).producer({
      createPartitioner: Partitioners.LegacyPartitioner,
    });

  let connected = false;

  async function ensureConnected(): Promise<void> {
    if (connected) {
      return;
    }

    await producer.connect();
    connected = true;
  }

  return {
    async publishTraceJobRequested(input): Promise<void> {
      await ensureConnected();

      const message = createTraceJobRequestedMessage(input);
      await producer.send({
        topic: config.jobTopic,
        messages: [
          {
            key: input.jobId,
            value: serializeJobQueueMessage(message),
          },
        ],
      });
    },

    async stop(): Promise<void> {
      if (!connected) {
        return;
      }

      await producer.disconnect();
      connected = false;
    },
  };
}

export function createKafkaJobConsumer(options: KafkaJobConsumerOptions): KafkaJobConsumer {
  const config = options.config ?? loadKafkaConfig();
  const consumer =
    options.consumer ??
    new Kafka({
      clientId: config.clientId,
      brokers: config.brokers,
      logLevel: logLevel.WARN,
    }).consumer({ groupId: options.groupId ?? config.groupId });

  return {
    async start(): Promise<void> {
      await consumer.connect();
      await consumer.subscribe({
        topic: config.jobTopic,
        fromBeginning: options.fromBeginning ?? false,
      });
      await consumer.run({
        eachMessage: async (payload) => {
          await handleKafkaMessage(payload, options);
        },
      });
    },

    async stop(): Promise<void> {
      await consumer.disconnect();
    },
  };
}

async function handleKafkaMessage(
  payload: EachMessagePayload,
  options: KafkaJobConsumerOptions,
): Promise<void> {
  const metadata = readMetadata(payload);

  try {
    const rawValue = payload.message.value;
    if (!rawValue) {
      throw new Error("invalid job queue message: body is empty");
    }

    await options.eachMessage(parseJobQueueMessage(rawValue), metadata);
  } catch (error) {
    if (!options.onInvalidMessage) {
      throw error;
    }

    await options.onInvalidMessage(toError(error), metadata);
  }
}

function readMetadata(payload: EachMessagePayload): JobQueueMessageMetadata {
  return {
    topic: payload.topic,
    partition: payload.partition,
    offset: payload.message.offset,
    key: payload.message.key?.toString("utf8") ?? null,
    timestamp: payload.message.timestamp,
  };
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
