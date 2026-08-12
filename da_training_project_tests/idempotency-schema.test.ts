import { describe, expect, it } from "vitest";

import { parseSubmitCodeRequest } from "../apps/server/src/schemas/submitCode.js";

describe("idempotency key validation in parseSubmitCodeRequest", () => {
  const validBody = {
    language: "cpp",
    code: "int main() { return 0; }",
    input: null,
  };

  it("accepts a request without an idempotency key", () => {
    const result = parseSubmitCodeRequest(validBody);

    expect(result).toEqual(
      expect.objectContaining({
        language: "cpp",
        code: expect.any(String),
      }),
    );
  });

  it("accepts a valid idempotency key with alphanumeric characters", () => {
    const result = parseSubmitCodeRequest(validBody, "abc123");

    expect(result).toEqual(
      expect.objectContaining({
        language: "cpp",
        idempotencyKey: "abc123",
      }),
    );
  });

  it("accepts a valid idempotency key with dots, underscores, and dashes", () => {
    const result = parseSubmitCodeRequest(validBody, "req-key_v2.0");

    expect(result).toEqual(
      expect.objectContaining({
        idempotencyKey: "req-key_v2.0",
      }),
    );
  });

  it("accepts a 1-character idempotency key", () => {
    const result = parseSubmitCodeRequest(validBody, "x");

    expect(result).toEqual(
      expect.objectContaining({
        idempotencyKey: "x",
      }),
    );
  });

  it("accepts a 128-character idempotency key", () => {
    const key = "a".repeat(128);
    const result = parseSubmitCodeRequest(validBody, key);

    expect(result).toEqual(
      expect.objectContaining({
        idempotencyKey: key,
      }),
    );
  });

  it("rejects an empty string idempotency key", () => {
    expect(() => parseSubmitCodeRequest(validBody, "")).toThrow();
  });

  it("rejects an idempotency key longer than 128 characters", () => {
    const key = "a".repeat(129);
    expect(() => parseSubmitCodeRequest(validBody, key)).toThrow();
  });

  it("rejects an idempotency key with spaces", () => {
    expect(() => parseSubmitCodeRequest(validBody, "has space")).toThrow();
  });

  it("rejects an idempotency key with special characters", () => {
    expect(() => parseSubmitCodeRequest(validBody, "key@#$%")).toThrow();
  });

  it("rejects an idempotency key with forward slashes", () => {
    expect(() => parseSubmitCodeRequest(validBody, "path/key")).toThrow();
  });

  it("does not break existing validation for missing language", () => {
    expect(() =>
      parseSubmitCodeRequest({ code: "int main() {}", input: null }),
    ).toThrow();
  });

  it("does not break existing validation for empty code", () => {
    expect(() =>
      parseSubmitCodeRequest({
        language: "cpp",
        code: "",
        input: null,
      }),
    ).toThrow();
  });
});
