import type { FastifyInstance, FastifyRequest } from "fastify";

type RateBucket = {
  windowStartedAt: number;
  count: number;
};

const submitBuckets = new Map<string, RateBucket>();
const windowMs = 60_000;

export function registerRequestGuards(server: FastifyInstance): void {
  server.addHook("preHandler", async (request, reply) => {
    if (request.method !== "POST" || request.routeOptions.url !== "/v1/submitCode") {
      return;
    }

    if (!authorizeSubmitRequest(request)) {
      await reply.code(401).send({
        error: {
          code: "unauthorized",
          message: "invalid submit api key",
        },
      });
      return;
    }

    if (!consumeSubmitRateLimit(request.ip)) {
      await reply.code(429).send({
        error: {
          code: "rate_limited",
          message: "too many submissions",
        },
      });
      return;
    }
  });
}

function authorizeSubmitRequest(request: FastifyRequest): boolean {
  const requiredKey = process.env.SUBMIT_API_KEY;
  if (!requiredKey) {
    return true;
  }

  const providedKey = request.headers["x-api-key"];
  return providedKey === requiredKey;
}

function consumeSubmitRateLimit(clientId: string): boolean {
  const limit = Number(process.env.SUBMIT_RATE_LIMIT_MAX_PER_MINUTE ?? 60);
  if (!Number.isFinite(limit) || limit <= 0) {
    return true;
  }

  const now = Date.now();
  const bucket = submitBuckets.get(clientId);

  if (!bucket || now - bucket.windowStartedAt >= windowMs) {
    submitBuckets.set(clientId, {
      windowStartedAt: now,
      count: 1,
    });
    return true;
  }

  if (bucket.count >= limit) {
    return false;
  }

  bucket.count += 1;
  return true;
}

export function resetSubmitRequestGuardsForTests(): void {
  submitBuckets.clear();
}
