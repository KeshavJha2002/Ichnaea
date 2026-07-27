import { spawn, spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const hasComposeV2 = spawnSync("docker", ["compose", "version"], {
  stdio: "ignore",
}).status === 0;

const command = hasComposeV2 ? "docker" : "docker-compose";
const commandArgs = hasComposeV2 ? ["compose", ...args] : args;
const environment = hasComposeV2
  ? process.env
  : { ...process.env, DOCKER_API_VERSION: process.env.DOCKER_API_VERSION ?? "1.44" };

const child = spawn(command, commandArgs, {
  stdio: "inherit",
  env: environment,
});

child.once("error", (error) => {
  console.error(`failed to start ${command}: ${error.message}`);
  process.exitCode = 1;
});

child.once("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exitCode = code ?? 1;
});
