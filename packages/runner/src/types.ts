export type RuntimeStatus = "idle" | "busy" | "unhealthy";

export type RuntimeRecord = {
  runtimeId: string;
  containerId: string;
  containerName: string;
  status: RuntimeStatus;
  attachedJobId?: string;
  attachedAt?: Date;
};

export type RuntimeLease = {
  runtimeId: string;
  containerId: string;
  containerName: string;
};

export type RunCppRequest = {
  jobId: string;
  sourcePath: string;
  inputPath?: string;
  outputObjectId: string;
  timeoutSeconds: number;
  compileTimeoutSeconds?: number;
  cleanupInput?: boolean;
};

export type RunCppResultPhase = "compile" | "run";

export type RunCppResult = {
  phase: RunCppResultPhase;
  exitCode: number;
  timedOut: boolean;
  stdoutObjectId: string;
  stderrObjectId: string;
};

export type RuntimeStoreSnapshot = {
  runtimes: RuntimeRecord[];
  idleCount: number;
  busyCount: number;
  unhealthyCount: number;
};
