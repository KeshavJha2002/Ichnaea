export type KafkaConfig = {
  clientId: string;
  brokers: string[];
  jobTopic: string;
  groupId: string;
};

export function loadKafkaConfig(env: NodeJS.ProcessEnv = process.env): KafkaConfig {
  return {
    clientId: env.KAFKA_CLIENT_ID ?? "tracer",
    brokers: readCsv(env.KAFKA_BROKERS ?? "localhost:9094"),
    jobTopic: env.KAFKA_JOB_TOPIC ?? "tracer.jobs.v1",
    groupId: env.KAFKA_GROUP_ID ?? "tracer-workers",
  };
}

function readCsv(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}
