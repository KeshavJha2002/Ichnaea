import { spawn } from "node:child_process";

try {
  process.loadEnvFile(".env");
} catch (error) {
  if (error?.code !== "ENOENT") {
    throw error;
  }
}

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const serverPort = process.env.PORT ?? "3010";
const serverEnvironment = {
  ...process.env,
  HOST: process.env.HOST ?? "127.0.0.1",
  PORT: serverPort,
};
const frontendEnvironment = {
  ...process.env,
  VITE_TRACER_API_TARGET:
    process.env.VITE_TRACER_API_TARGET ?? `http://127.0.0.1:${serverPort}`,
};
const children = [
  spawn(npmCommand, ["run", "dev:server"], {
    stdio: "inherit",
    env: serverEnvironment,
    detached: process.platform !== "win32",
  }),
  spawn(npmCommand, ["run", "dev:frontend"], {
    stdio: "inherit",
    env: frontendEnvironment,
    detached: process.platform !== "win32",
  }),
];

let shuttingDown = false;

function stopChildren(signal = "SIGTERM") {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode !== null || child.killed || child.pid === undefined) {
      continue;
    }

    if (process.platform === "win32") {
      child.kill(signal);
    } else {
      try {
        process.kill(-child.pid, signal);
      } catch {
        child.kill(signal);
      }
    }
  }
}

for (const child of children) {
  child.once("error", (error) => {
    console.error("failed to start development process", error);
    stopChildren();
    process.exitCode = 1;
  });

  child.once("exit", (code, signal) => {
    if (!shuttingDown && code !== 0) {
      console.error(`development process exited with ${signal ?? `code ${code}`}`);
      stopChildren();
      process.exitCode = code ?? 1;
    }
  });
}

process.once("SIGINT", () => {
  stopChildren("SIGINT");
});
process.once("SIGTERM", () => {
  stopChildren("SIGTERM");
});
