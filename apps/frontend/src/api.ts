export type SubmitCodeResponse = {
  job_id: string;
  status: string;
  status_url: string;
  result_url: string;
  expires_at: string;
};

export type JobStatusResponse = {
  job_id: string;
  status: string;
};

export type JobResultResponse =
  | {
      job_id: string;
      status: string;
      terminal: false;
    }
  | {
      job_id: string;
      status: "completed";
      terminal: true;
      static_json: string;
      trace_jsonl: string;
      static_tree_svg: string | null;
    }
  | {
      job_id: string;
      status: string;
      terminal: true;
      error: unknown;
    };

export type DemoSample = {
  id: string;
  title: string;
  description: string;
  sourcePath: string;
  staticJsonPath: string;
  traceJsonlPath: string;
  staticTreeSvgPath: string;
  eventCount: number;
  exitCode: number;
};

export type DemoManifest = {
  schemaVersion: 1;
  generatedAt: string;
  samples: DemoSample[];
};

export type DemoSampleArtifacts = {
  sample: DemoSample;
  source: string;
  static_json: string;
  trace_jsonl: string;
  static_tree_svg: string;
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

export async function fetchJobResult(signedJobId: string): Promise<JobResultResponse> {
  const response = await fetch(`/v1/jobs/${encodeURIComponent(signedJobId)}/result`);
  return readJsonResponse<JobResultResponse>(response);
}

export async function fetchDemoManifest(): Promise<DemoManifest> {
  const response = await fetch("/demo-samples/manifest.json");
  return readJsonResponse<DemoManifest>(response);
}

export async function fetchDemoSampleArtifacts(sample: DemoSample): Promise<DemoSampleArtifacts> {
  const [source, staticJson, traceJsonl, staticTreeSvg] = await Promise.all([
    fetchText(sample.sourcePath),
    fetchText(sample.staticJsonPath),
    fetchText(sample.traceJsonlPath),
    fetchText(sample.staticTreeSvgPath),
  ]);

  return {
    sample,
    source,
    static_json: staticJson,
    trace_jsonl: traceJsonl,
    static_tree_svg: staticTreeSvg,
  };
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  return response.json() as Promise<T>;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  return response.text();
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
