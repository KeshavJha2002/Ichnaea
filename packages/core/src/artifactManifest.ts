export type ArtifactKind =
  | "original_cpp"
  | "normalized_cpp"
  | "static_json"
  | "static_tree_svg"
  | "trace_jsonl"
  | "instrumented_cpp"
  | "compile_stdout"
  | "compile_stderr"
  | "runtime_stdout"
  | "runtime_stderr"
  | "error_json";

export type ArtifactRef = {
  kind: ArtifactKind;
  objectId: string;
  byteLength?: number;
  contentType?: string;
  sha256?: string;
};

export type ArtifactManifest = {
  jobId: string;
  artifacts: ArtifactRef[];
  createdAt: string;
};
