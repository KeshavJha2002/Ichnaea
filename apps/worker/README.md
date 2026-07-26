# Worker

Async job worker that runs shared stage handlers around the core tracing pipeline.

The worker owns leases, retries, runtime acquisition, cleanup, and job status transitions. Stage-specific logic stays inside handlers:

- `stageOneValidation`: compile/run original code.
- `stageTwoTracing`: AST generation, trace injection, traced execution, artifact commit.

