import { validateCppSourcePolicy } from "../security/cppSourcePolicy.js";
import { createExecutableCppSource } from "../security/cppSourceNormalizer.js";

export type SubmitCodeRequest = {
  language: "cpp";
  code: string;
  executableCode: string;
  input: unknown;
  idempotencyKey?: string;
};

const MAX_CODE_BYTES = 256 * 1024;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.-]+$/;

export function parseSubmitCodeRequest(
  input: unknown,
  idempotencyKey?: string,
): SubmitCodeRequest {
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

  const executableCode = createExecutableCppSource(candidate.code);

  if (Buffer.byteLength(executableCode, "utf8") > MAX_CODE_BYTES) {
    throw new Error("code exceeds the 256KB MVP limit");
  }

  validateCppSourcePolicy(executableCode);

  if (idempotencyKey !== undefined) {
    if (
      typeof idempotencyKey !== "string" ||
      idempotencyKey.length < 1 ||
      idempotencyKey.length > 128 ||
      !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)
    ) {
      throw new Error(
        "Idempotency-Key header must be 1-128 characters from [A-Za-z0-9_.-]",
      );
    }
  }

  return {
    language: "cpp",
    code: candidate.code,
    executableCode,
    input: candidate.input ?? null,
    idempotencyKey,
  };
}
