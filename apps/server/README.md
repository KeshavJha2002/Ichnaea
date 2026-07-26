# Server

HTTP API boundary for submission, job status, SSE updates, and replay artifact access.

Initial endpoints:

- `POST /v1/submitCode`
- `GET /v1/jobs/:signed_job_id`

The server owns request validation, job creation, public job IDs, and response formatting. It does not run Clang or user code directly.
