import { spawn, spawnSync } from "node:child_process";

const compose = spawn("node", ["scripts/compose.mjs", "up", "-d", "postgres", "kafka"], {
  stdio: "inherit",
});

const composeExitCode = await new Promise((resolve, reject) => {
  compose.once("error", reject);
  compose.once("exit", (code) => resolve(code ?? 1));
});

if (composeExitCode !== 0) {
  process.exitCode = composeExitCode;
} else {
  await waitForService("Postgres", [
    "exec",
    "tracer-postgres",
    "pg_isready",
    "-U",
    process.env.POSTGRES_USER ?? "tracer",
    "-d",
    process.env.POSTGRES_DB ?? "tracer",
  ]);

  await waitForService("Kafka", [
    "exec",
    "tracer-kafka",
    "/opt/kafka/bin/kafka-topics.sh",
    "--bootstrap-server",
    "localhost:9092",
    "--list",
  ]);

  runDocker([
    "exec",
    "tracer-kafka",
    "/opt/kafka/bin/kafka-topics.sh",
    "--bootstrap-server",
    "localhost:9092",
    "--create",
    "--if-not-exists",
    "--topic",
    process.env.KAFKA_JOB_TOPIC ?? "tracer.jobs.v1",
    "--partitions",
    "1",
    "--replication-factor",
    "1",
  ]);

  console.log("development infrastructure is ready");
}

async function waitForService(name, args) {
  const deadline = Date.now() + 60_000;

  while (Date.now() < deadline) {
    if (runDocker(args, false) === 0) {
      console.log(`${name} is ready`);
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(`${name} did not become ready within 60 seconds`);
}

function runDocker(args, inheritOutput = true) {
  const result = spawnSync("docker", args, {
    stdio: inheritOutput ? "inherit" : "ignore",
  });

  if (result.error) {
    throw result.error;
  }

  return result.status ?? 1;
}
