export type SubmitCodeResponse = {
  job_id: string;
  status: string;
  status_url: string;
  events_url: string;
  expires_at: string;
};

export type JobStatusResponse = {
  job_id: string;
  status: string;
};

export type ArtifactKind = "static_json" | "trace_jsonl";

export type JobEventMessage = {
  event: string;
  data: unknown;
};

type ApiErrorResponse = {
  error?: {
    code?: string;
    message?: string;
  };
};

export async function submitCode(code: string): Promise<SubmitCodeResponse> {
  const submitApiKey = import.meta.env.VITE_SUBMIT_API_KEY as string | undefined;
  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };

  if (submitApiKey) {
    headers["x-api-key"] = submitApiKey;
  }

  const response = await fetch("/v1/submitCode", {
    method: "POST",
    headers,
    body: JSON.stringify({
      language: "cpp",
      code
    })
  });

  return readJsonResponse<SubmitCodeResponse>(response);
}

export async function fetchJobStatus(signedJobId: string): Promise<JobStatusResponse> {
  const response = await fetch(`/v1/jobs/${encodeURIComponent(signedJobId)}`);
  return readJsonResponse<JobStatusResponse>(response);
}

export async function fetchArtifact(signedJobId: string, kind: ArtifactKind): Promise<string> {
  const response = await fetch(`/v1/jobs/${encodeURIComponent(signedJobId)}/artifacts/${kind}`);
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  return response.text();
}

export function subscribeToJobEvents(
  signedJobId: string,
  onMessage: (message: JobEventMessage) => void,
  onError: (message: string) => void
): EventSource {
  const source = new EventSource(`/v1/jobs/${encodeURIComponent(signedJobId)}/events`);
  const eventNames = [
    "connected",
    "job_status_changed",
    "stage_one_completed",
    "stage_one_failed",
    "stage_two_failed",
    "execution_completed",
    "stream_error"
  ];

  for (const eventName of eventNames) {
    source.addEventListener(eventName, (event) => {
      onMessage({
        event: eventName,
        data: parseEventData((event as MessageEvent).data)
      });
    });
  }

  source.onerror = () => {
    onError("The job event stream disconnected.");
  };

  return source;
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  return response.json() as Promise<T>;
}

async function readErrorMessage(response: Response): Promise<string> {
  let payload: ApiErrorResponse | null = null;
  try {
    payload = (await response.json()) as ApiErrorResponse;
  } catch {
    return `Request failed with status ${response.status}`;
  }

  return payload?.error?.message ?? `Request failed with status ${response.status}`;
}

function parseEventData(source: string): unknown {
  try {
    return JSON.parse(source);
  } catch {
    return source;
  }
}
