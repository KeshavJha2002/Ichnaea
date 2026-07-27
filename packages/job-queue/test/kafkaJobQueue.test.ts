import { describe, expect, it, vi } from "vitest";

import {
  createKafkaJobConsumer,
  createKafkaJobProducer,
  parseJobQueueMessage,
} from "../src/index.js";

describe("createKafkaJobProducer", () => {
  it("publishes trace job messages with job id as the Kafka key", async () => {
    const producer = {
      connect: vi.fn(),
      send: vi.fn(),
      disconnect: vi.fn(),
    };

    const jobProducer = createKafkaJobProducer({
      config: {
        clientId: "test-client",
        brokers: ["localhost:9094"],
        jobTopic: "tracer.jobs.v1",
        groupId: "unused",
      },
      producer,
    });

    await jobProducer.publishTraceJobRequested({
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      stage: "s1",
      attempt: 1,
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    expect(producer.connect).toHaveBeenCalledOnce();
    expect(producer.send).toHaveBeenCalledWith({
      topic: "tracer.jobs.v1",
      messages: [
        {
          key: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          value: expect.any(String),
        },
      ],
    });

    const sentValue = producer.send.mock.calls[0]?.[0].messages[0].value;
    expect(parseJobQueueMessage(sentValue)).toEqual({
      schemaVersion: 1,
      messageType: "trace_job_requested",
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      stage: "s1",
      attempt: 1,
      createdAt: "2026-07-27T00:00:00.000Z",
    });
  });
});

describe("createKafkaJobConsumer", () => {
  it("parses consumed messages and forwards metadata", async () => {
    const eachMessage = vi.fn();
    const consumer = {
      connect: vi.fn(),
      subscribe: vi.fn(),
      run: vi.fn(),
      disconnect: vi.fn(),
    };

    const jobConsumer = createKafkaJobConsumer({
      config: {
        clientId: "test-client",
        brokers: ["localhost:9094"],
        jobTopic: "tracer.jobs.v1",
        groupId: "tracer-workers-s1",
      },
      consumer,
      eachMessage,
    });

    await jobConsumer.start();
    const runner = consumer.run.mock.calls[0]?.[0].eachMessage;

    await runner({
      topic: "tracer.jobs.v1",
      partition: 2,
      message: {
        offset: "11",
        key: Buffer.from("91f98928-bc3e-4235-a6df-57ff3b4f533e"),
        timestamp: "1785081600000",
        value: Buffer.from(
          JSON.stringify({
            schemaVersion: 1,
            messageType: "trace_job_requested",
            jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
            stage: "s1",
            attempt: 1,
            createdAt: "2026-07-27T00:00:00.000Z",
          }),
        ),
        attributes: 0,
        headers: {},
      },
      heartbeat: vi.fn(),
      pause: vi.fn(),
    });

    expect(eachMessage).toHaveBeenCalledWith(
      {
        schemaVersion: 1,
        messageType: "trace_job_requested",
        jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
        stage: "s1",
        attempt: 1,
        createdAt: "2026-07-27T00:00:00.000Z",
      },
      {
        topic: "tracer.jobs.v1",
        partition: 2,
        offset: "11",
        key: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
        timestamp: "1785081600000",
      },
    );
  });
});
