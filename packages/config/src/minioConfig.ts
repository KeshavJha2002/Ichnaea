export type MinioConfig = {
  endpoint: string;
  publicEndpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  forcePathStyle: boolean;
};

export function loadMinioConfig(env: NodeJS.ProcessEnv = process.env): MinioConfig {
  return {
    endpoint: env.MINIO_ENDPOINT ?? "http://localhost:9000",
    publicEndpoint: env.MINIO_PUBLIC_ENDPOINT ?? "http://localhost:9000",
    region: env.MINIO_REGION ?? "us-east-1",
    accessKeyId: env.MINIO_ACCESS_KEY_ID ?? "tracer",
    secretAccessKey: env.MINIO_SECRET_ACCESS_KEY ?? "tracer-secret",
    bucket: env.MINIO_BUCKET ?? "tracer-artifacts",
    forcePathStyle: readBoolean(env.MINIO_FORCE_PATH_STYLE, true),
  };
}

function readBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.length === 0) {
    return fallback;
  }

  return value === "true" || value === "1";
}
