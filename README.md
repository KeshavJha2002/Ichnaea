# Tracer

Code-execution visualization MVP for restricted C++ submissions.

## Local Setup

```sh
npm install
npm run setup:local
```

This starts Postgres/Kafka, applies migrations, builds the C++ trace rewriter, and builds the sandbox runtime image.

## Run Locally

Start infrastructure once:

```sh
npm run dev:infra
npm run db:migrate
```

Then start the frontend and backend together:

```sh
npm run dev
```

The frontend runs on `http://localhost:5173` and proxies `/v1/*` to the backend on `http://127.0.0.1:3010` by default. Set `PORT` to use another backend port.

The worker is started separately when processing jobs locally:

```sh
npm run dev:worker
```

## Production-Style Single Server

```sh
npm run build:app
FRONTEND_DIST_DIR=apps/frontend/dist npm run dev:server
```

When `FRONTEND_DIST_DIR` points at a built frontend, Fastify serves the UI and keeps `/v1/*` reserved for API routes.

## Verification

```sh
npm test
npm run typecheck
npm run build
npm run smoke:backend
npm run runtime:smoke -- /tmp/tracer-runtime-smoke.cpp
```
