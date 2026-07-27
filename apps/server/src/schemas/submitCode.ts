import { validateCppSourcePolicy } from "../security/cppSourcePolicy.js";

export type SubmitCodeRequest = {
  language: "cpp";
  code: string;
  input: unknown;
};

const MAX_CODE_BYTES = 256 * 1024;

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

  if (Buffer.byteLength(candidate.code, "utf8") > MAX_CODE_BYTES) {
    throw new Error("code exceeds the 256KB MVP limit");
  }

  validateCppSourcePolicy(candidate.code);

  return {
    language: "cpp",
    code: candidate.code,
    input: candidate.input ?? null,
  };
}
