export type SubmitCodeResponse = {
  job_id: string;
  status: "ready_s1";
  status_url: string;
  events_url: string;
  expires_at: string;
};

export type SubmitCodeErrorResponse = {
  error: {
    code:
      | "invalid_request"
      | "payload_too_large"
      | "internal_error"
      | "unauthorized"
      | "rate_limited";
    message: string;
  };
};
