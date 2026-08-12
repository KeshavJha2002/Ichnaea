# Tracer

Live static demo: https://ichnaea-frontend-xs8j-iota.vercel.app/

![HLD Design](./design/mvp.png)

Tracer is a v1 MVP for **Ichnea**, an deterministic C++ code-execution visualization.

A user submits one self-contained C++ file. The backend validates the source, stores it as a job artifact, queues the job, executes it once for validation, then instruments and re-executes it to produce static metadata, a JSONL execution trace, and a generated recursion-tree SVG. The frontend loads the final job result and renders an interactive replay graph.

This version is intentionally scoped to code-flow tracing. It focuses on call stack, call chain, function parameters, returns, loops, and recursion structure. Full variable-state replay is a future goal.

## V1 Scope

Supported:

- One C++ source file.
- `language: "cpp"` submissions only.
- Competitive-programming style code with a complete `main`.
- A narrow C++ standard-library header set.
- Execution source is prepared with explicit approved headers and `using namespace std;`.
- Duplicate convenience includes, including `#include <bits/stdc++.h>`, are stripped from the execution source before compile/run.
- Static AST dump through Clang.
- Source rewriting through the local C++ trace rewriter.
- Docker-based compile/run sandbox.
- Ordered JSONL runtime events.
- React Flow replay graph with progressive node reveal and focus mode.
- Deterministic generated SVG tree artifact.

Not supported as a product guarantee in v1:

- Arbitrary C++ programs.
- Filesystem, network, process, signal, port, or thread behavior.
- Multi-file projects.
- User-controlled build systems.
- Interactive stdin sessions.
- Complete heap/object/state reconstruction.
- Pointers as memory graphs. Pointer-related values matter only when they appear in traced function-call data.

## Architecture

```text
Frontend
  |
  | POST /v1/submitCode
  v
Fastify API
  | validates source policy
  | writes original.cpp, execution.cpp, and input.txt
  | inserts jobs row
  | publishes Kafka job message: stage=s1
  v
Kafka topic: tracer.jobs.v1
  |
  v
Worker loop
  |
  +--> Stage 1 validation
  |      claim ready_s1 job
  |      acquire runtime container
  |      compile and run execution.cpp
  |      write stdout/stderr/result artifacts
  |      update job to ready_s2
  |      publish Kafka job message: stage=s2
  |
  +--> Stage 2 tracing
         claim ready_s2 job
         generate Clang AST dump from original.cpp
         write static.json for original.cpp
         run trace rewriter against execution.cpp
         compile and run traced C++
         write trace JSONL, stdout, traced.cpp, static-tree.svg
         update job to completed

Frontend
  |
  | GET /v1/jobs/:signedJobId/result
  v
Renders trace graph, replay controls, and generated tree overlay
```

## Component Boundaries

- `apps/frontend`: React/Vite UI. Owns source editor, submit action, polling loader, React Flow rendering, replay controls, generated tree overlay.
- `apps/server`: Fastify API. Owns request validation, signed public job IDs, source policy enforcement, job creation, job status/result/artifact routes.
- `apps/worker`: Kafka consumer and stage orchestration. Owns S1/S2 job claims, retries, job status transitions, artifact manifest writes, purge worker.
- `packages/job-queue`: Kafka message schema, parser, producer/consumer implementation.
- `packages/job-store`: Postgres pool, migrations, table checks, and job persistence functions.
- `packages/runner`: Runtime pool manager and C++ code runner abstraction over Docker.
- `packages/config`: Environment-driven config loaders for Postgres, Kafka, runtime, and MinIO-compatible settings.
- `packages/core`: Shared job status and artifact manifest types.
- `tools/cpp-tracer`: C++ trace runtime header and Clang-based trace rewriter.
- `docker/cpp-runtime`: Minimal C++ compile/run container image.
- `migrations`: SQL migrations for durable metadata.

## Folder Hierarchy

```text
.
├── apps
│   ├── frontend
│   │   └── src
│   ├── server
│   │   ├── src
│   │   │   ├── config
│   │   │   ├── contracts
│   │   │   ├── http
│   │   │   ├── routes
│   │   │   ├── schemas
│   │   │   ├── security
│   │   │   └── services
│   │   └── test
│   └── worker
│       ├── src
│       │   ├── cleanup
│       │   ├── config
│       │   ├── handlers
│       │   ├── orchestration
│       │   ├── runtime
│       │   └── stages
│       └── test
├── docker
│   └── cpp-runtime
├── migrations
├── packages
│   ├── config
│   ├── core
│   ├── job-queue
│   ├── job-store
│   └── runner
├── scripts
└── tools
    └── cpp-tracer
```

## Data Stores

### Postgres

Postgres stores durable job metadata and state transitions. It does not store large code or trace bodies directly.

`migrations/001_jobs.sql`:

```sql
CREATE TYPE job_status AS ENUM (
  'ready_s1',
  'running_s1',
  'code_error_s1',
  'infra_failed_s1',
  'ready_s2',
  'running_s2',
  'instrument_error_s2',
  'code_error_s2',
  'infra_failed_s2',
  'completed',
  'timed_out',
  'purged'
);

CREATE TABLE jobs (
  job_id UUID PRIMARY KEY,
  public_job_id TEXT NOT NULL UNIQUE,
  language TEXT NOT NULL CHECK (language = 'cpp'),
  status job_status NOT NULL DEFAULT 'ready_s1',
  original_code_object_id TEXT,
  input_object_id TEXT,
  output_object_id TEXT,
  error JSONB,
  retry_s1_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_s1_count >= 0),
  retry_s2_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_s2_count >= 0),
  lease_owner TEXT,
  lease_expires_at TIMESTAMPTZ,
  analyzer_version TEXT,
  instrumenter_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
```

`migrations/002_runtime_store.sql` defines a `runtime_store` table, but the current v1 runtime pool is kept in worker memory. The table remains available for future multi-worker/runtime coordination.

`migrations/003_job_artifact_manifest.sql`:

```sql
ALTER TABLE jobs
ADD COLUMN artifact_manifest JSONB;
```

### Object Store

In local v1, artifacts are file-backed under `RUNTIME_OBJECT_ROOT`, defaulting to:

```text
.runtime/objects
```

The code has MinIO-compatible config in `packages/config/src/minioConfig.ts`, but object IO is currently implemented against the local runtime object directory. Docker Compose currently starts Postgres and Kafka only. A production deployment should replace this filesystem adapter with S3/MinIO-compatible object storage behind the same object-id model.

Common object IDs:

```text
{job_id}/original.cpp
{job_id}/execution.cpp
{job_id}/input.txt
{job_id}/s1/stdout.txt
{job_id}/s1/stderr.txt
{job_id}/s1/compile_stderr.txt
{job_id}/s1/result.json
{job_id}/s2/ast.dump.txt
{job_id}/s2/static.json
{job_id}/s2/static-tree.svg
{job_id}/s2/traced.cpp
{job_id}/s2/traced-run/stdout.txt
{job_id}/s2/traced-run/stderr.txt
{job_id}/s2/traced-run/compile_stderr.txt
{job_id}/s2/traced-run/result.json
```

`original.cpp` is the submitted source and is used for static metadata, source display, and AST-dump attempts. `execution.cpp` is generated by the API for sandbox execution. It prepends the approved C++ header set plus `using namespace std;`, and strips duplicate convenience includes from the executable copy. The AST dump does not require this prelude; if the original source omits includes, the AST dump artifact may contain compiler diagnostics, but S2 tracing still uses `execution.cpp`.

The object store should have a TTL/purge policy. The current job row already has `expires_at`, and the worker includes purge flow support for marking expired jobs as `purged`.

### Kafka

Kafka is used for job queueing. The default topic is:

```text
tracer.jobs.v1
```

The queue message is schema-versioned JSON:

```json
{
  "schemaVersion": 1,
  "messageType": "trace_job_requested",
  "jobId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1",
  "stage": "s1",
  "attempt": 1,
  "createdAt": "2026-07-28T00:00:00.000Z"
}
```

`stage` is either `s1` or `s2`.

## Important JSON Contracts

### Submit Request

```json
{
  "language": "cpp",
  "code": "#include <iostream>\nint main(){ std::cout << 1 << \"\\n\"; }"
}
```

`input` is accepted by the backend contract but the frontend v1 sends the full code only. If present, string input is written directly to `input.txt`; other JSON values are serialized as JSON plus a trailing newline.

### Submit Response

```json
{
  "job_id": "job_public-id.signature",
  "status": "ready_s1",
  "status_url": "/v1/jobs/job_public-id.signature",
  "result_url": "/v1/jobs/job_public-id.signature/result",
  "expires_at": "2026-07-28T06:00:00.000Z"
}
```

The public job ID is signed. API routes verify the signature before reading job state or artifacts.

### Job Result While Running

```json
{
  "job_id": "job_public-id.signature",
  "status": "running_s2",
  "terminal": false
}
```

### Completed Job Result

```json
{
  "job_id": "job_public-id.signature",
  "status": "completed",
  "terminal": true,
  "static_json": "{...}",
  "trace_jsonl": "{\"sequence\":1,\"event\":\"call_enter\"}\n",
  "static_tree_svg": "<svg>...</svg>"
}
```

### Failed Job Result

```json
{
  "job_id": "job_public-id.signature",
  "status": "code_error_s1",
  "terminal": true,
  "error": {
    "message": "/input/job-id/main.cpp:12:5: error: expected ';' after expression",
    "status": "code_error_s1",
    "retryable": false
  }
}
```

For `code_error_s1` and `code_error_s2`, `error.message` is the compiler stderr when available. This is intentionally user-facing so the submitted code can be fixed without checking worker logs. Generic stage messages are only used as a fallback when the stderr artifact cannot be read.

### Static JSON Artifact

`static.json` is produced in S2 and points at the original submitted source, not the generated execution source:

```json
{
  "schemaVersion": 1,
  "jobId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1",
  "language": "cpp",
  "generatedAt": "2026-07-28T00:00:00.000Z",
  "source": {
    "objectId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1/original.cpp",
    "byteLength": 128,
    "sha256": "..."
  },
  "input": {
    "objectId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1/input.txt",
    "byteLength": 0,
    "sha256": "..."
  },
  "ast": {
    "objectId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1/s2/ast.dump.txt",
    "byteLength": 2048,
    "sha256": "..."
  }
}
```

### Trace JSONL Artifact

The traced executable writes ordered JSON lines to stderr. The frontend parses these lines into replay events.

Example event shape:

```json
{"sequence":1,"event":"call_enter","callId":1,"parentCallId":0,"functionName":"main","depth":0}
```

Other event categories currently used by the visualizer include function params, returns, branch/iteration-related events, runtime stdout, and failures as emitted by the tracing runtime/rewriter.

### Artifact Manifest

The job row stores `artifact_manifest` as JSONB:

```json
{
  "jobId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1",
  "createdAt": "2026-07-28T00:00:00.000Z",
  "artifacts": [
    {
      "kind": "static_json",
      "objectId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1/s2/static.json",
      "contentType": "application/json"
    },
    {
      "kind": "trace_jsonl",
      "objectId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1/s2/traced-run/stderr.txt",
      "contentType": "application/x-ndjson"
    },
    {
      "kind": "static_tree_svg",
      "objectId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1/s2/static-tree.svg",
      "contentType": "image/svg+xml"
    }
  ]
}
```

Valid artifact kinds are defined in `packages/core/src/artifactManifest.ts`.

### Runtime Result JSON

The C++ runtime writes a `result.json` for each execution:

```json
{
  "phase": "run",
  "exitCode": 0,
  "timedOut": false,
  "stdoutObjectId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1/s1/stdout.txt",
  "stderrObjectId": "2b3e0d84-34ef-4f63-9c0e-0264d2e3c6a1/s1/stderr.txt"
}
```

## Runtime And Security

Runtime containers are created by `RuntimeStoreManager`.

Default runtime settings:

- Pool size: `6`
- Memory limit: `512m`
- Network: disabled with Docker `--network none`
- Read-only container filesystem
- Writable tmpfs for `/tmp` and `/workspace`
- Object output mounted at `/objects`
- Input mounted read-only at `/input`
- PID limit: `64`
- Stage 1 run timeout: `4s`
- Stage 2 traced run timeout: `40s`
- Compile timeout: `60s`

The source policy rejects unsupported headers and blocked identifiers for process, signal, filesystem, thread, and network behavior. This is a validation layer, not the only security boundary. The sandbox remains the primary containment layer.

## Local Setup

Install dependencies:

```sh
npm install
```

Prepare infrastructure, migrations, tracer binary, and runtime image:

```sh
npm run setup:local
```

This runs:

- `npm run dev:infra`
- `npm run db:migrate`
- `npm run cpp-tracer:build`
- `npm run runtime:build`

## Run Locally

Start infrastructure:

```sh
npm run dev:infra
```

Start frontend and API server:

```sh
npm run dev
```

Start worker:

```sh
npm run dev:worker
```

The frontend runs on:

```text
http://localhost:5173
```

The API server defaults to:

```text
http://127.0.0.1:3010
```

Vite proxies `/v1/*` to the API server during local development.

## Useful Commands

```sh
npm run dev:infra
npm run db:migrate
npm run dev
npm run dev:worker
npm run demo:prepare
npm run demo:build
npm run runtime:build
npm run runtime:start
npm run runtime:clean
npm run typecheck
npm test
npm run build
```

## Static Demo Deployment

The repo can build a read-only frontend-only demo for zero-cost static hosting. This mode does not start the API server, Kafka, Postgres, object storage, workers, or runtime containers.

The demo build uses the three C++ files in `demo/`:

- `buildBalancedBST.cpp`
- `karatsuba_multiplication.cpp`
- `minMaxTree.cpp`

Generate the bundled sample artifacts:

```sh
npm run demo:prepare
```

Run this locally after changing files in `demo/`. Commit the generated files under `apps/frontend/public/demo-samples` before deploying.

Build the static demo frontend:

```sh
npm run demo:build
```

The generated files are written to:

```text
apps/frontend/public/demo-samples
apps/frontend/dist
```

Vercel is configured by `vercel.json` to run:

```sh
npm run demo:build
```

and publish:

```text
apps/frontend/dist
```

In demo mode the UI loads bundled `source.cpp`, `static.json`, `trace.jsonl`, and `static-tree.svg` files from `/demo-samples`. Source is read-only and there is no submit route dependency. Vercel does not need Clang, Docker, Postgres, Kafka, or `tools/cpp-tracer/build`.

Production-style single server:

```sh
npm run build:app
FRONTEND_DIST_DIR=apps/frontend/dist npm run dev:server
```

## Verification

```sh
npm test
npm run typecheck
npm run build
npm run smoke:backend
npm run runtime:smoke -- /tmp/tracer-runtime-smoke.cpp
```

## Environment

Common local environment variables:

```sh
PORT=3010
PUBLIC_JOB_ID_SECRET=local-dev-secret
DATABASE_URL=postgres://tracer:tracer@localhost:5432/tracer
KAFKA_BROKERS=localhost:9094
KAFKA_JOB_TOPIC=tracer.jobs.v1
KAFKA_GROUP_ID=tracer-workers
RUNTIME_IMAGE_NAME=tracer-cpp-runtime:local
RUNTIME_POOL_SIZE=6
RUNTIME_MEMORY_LIMIT=512m
RUNTIME_INPUT_ROOT=.runtime/input
RUNTIME_OBJECT_ROOT=.runtime/objects
STAGE_TWO_TIMEOUT_SECONDS=40
```

MinIO-compatible config exists for future object-store integration:

```sh
MINIO_ENDPOINT=http://localhost:9000
MINIO_PUBLIC_ENDPOINT=http://localhost:9000
MINIO_REGION=us-east-1
MINIO_ACCESS_KEY_ID=tracer
MINIO_SECRET_ACCESS_KEY=tracer-secret
MINIO_BUCKET=tracer-artifacts
MINIO_FORCE_PATH_STYLE=true
```

## Future Goals

The next major product direction is a state-aware tracer.

Planned evolution:

- Version the runtime event schema more formally.
- Capture variable declarations, assignments, mutations, and previous/new values.
- Track scopes and stack frames as first-class replay entities.
- Add snapshots or checkpoints so rewind and random access do not require replaying every event from the beginning.
- Store large values separately with previews, byte limits, and truncation metadata.
- Preserve old traces after analyzer or instrumenter versions change.
- Move local filesystem artifacts behind S3/MinIO object storage.
- Add live streaming once the request-loader-result path is stable.
- Scale runtime scheduling beyond one in-memory worker runtime pool.
- Support richer C++ constructs incrementally instead of claiming arbitrary language support.

## Demo

A demo video will be added later.
