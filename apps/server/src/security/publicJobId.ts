import crypto from "node:crypto";

const TOKEN_PREFIX = "job_";

export function createSignedPublicJobId(
  secret: string = readPublicJobIdSecret(),
): string {
  const publicId = `${TOKEN_PREFIX}${crypto.randomUUID()}`;
  return `${publicId}.${sign(publicId, secret)}`;
}

export function verifySignedPublicJobId(
  signedPublicJobId: string,
  secret: string = readPublicJobIdSecret(),
): boolean {
  const [publicId, signature, extra] = signedPublicJobId.split(".");

  if (!publicId || !signature || extra !== undefined) {
    return false;
  }

  if (!publicId.startsWith(TOKEN_PREFIX)) {
    return false;
  }

  const expected = sign(publicId, secret);
  return timingSafeEqual(signature, expected);
}

function sign(value: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(value).digest("base64url");
}

function timingSafeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function readPublicJobIdSecret(): string {
  const secret = process.env.PUBLIC_JOB_ID_SECRET;

  if (!secret) {
    throw new Error("PUBLIC_JOB_ID_SECRET is required");
  }

  return secret;
}
