export type SubmitCodeRequest = {
  language: "cpp";
  code: string;
  input: unknown;
};

export function parseSubmitCodeRequest(input: unknown): SubmitCodeRequest {
  if (!input || typeof input !== "object") {
    throw new Error("request body must be an object");
  }

  const candidate = input as Record<string, unknown>;

  if (candidate.language !== "cpp") {
    throw new Error("language must be cpp");
  }

  if (typeof candidate.code !== "string" || candidate.code.length === 0) {
    throw new Error("code must be a non-empty string");
  }

  return {
    language: "cpp",
    code: candidate.code,
    input: candidate.input ?? null,
  };
}
