/** An error the API reports: stable code, generic message, never provider detail (spec/api.md §5). */
export type ApiErrorCode =
  | "BAD_REQUEST"
  | "ROUTE_NOT_ALLOWED"
  | "NOT_FOUND"
  | "CAMPAIGN_NOT_FOUND"
  | "ALLOCATION_NOT_FOUND"
  | "ALLOCATION_ALREADY_CLAIMED"
  | "CAMPAIGN_NOT_OPEN"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR"
  | "UPSTREAM_UNAVAILABLE"
  | "TREE_OUT_OF_SYNC"
  | "PAYLOAD_TOO_LARGE"
  | "CAMPAIGN_MISMATCH"
  | "REGISTRY_FULL";

const STATUS: Record<ApiErrorCode, number> = {
  BAD_REQUEST: 400,
  ROUTE_NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  CAMPAIGN_NOT_FOUND: 404,
  ALLOCATION_NOT_FOUND: 404,
  ALLOCATION_ALREADY_CLAIMED: 409,
  CAMPAIGN_NOT_OPEN: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  UPSTREAM_UNAVAILABLE: 502,
  TREE_OUT_OF_SYNC: 503,
  PAYLOAD_TOO_LARGE: 413,
  CAMPAIGN_MISMATCH: 422,
  REGISTRY_FULL: 503,
};

const MESSAGE: Record<ApiErrorCode, string> = {
  BAD_REQUEST: "The request is malformed.",
  ROUTE_NOT_ALLOWED: "This route is not allowed.",
  NOT_FOUND: "Unknown route.",
  CAMPAIGN_NOT_FOUND: "No campaign has this policy ID.",
  ALLOCATION_NOT_FOUND: "This credential has no allocation in the campaign.",
  ALLOCATION_ALREADY_CLAIMED: "This allocation was already claimed.",
  CAMPAIGN_NOT_OPEN: "The campaign is not open for claims.",
  RATE_LIMITED: "Too many requests. Try again shortly.",
  INTERNAL_ERROR: "Something went wrong on the relayer.",
  UPSTREAM_UNAVAILABLE: "The chain provider is unavailable.",
  TREE_OUT_OF_SYNC: "The relayer cannot tie this campaign to the chain right now. Try again shortly.",
  PAYLOAD_TOO_LARGE: "The request body is too large.",
  CAMPAIGN_MISMATCH: "The campaign is not on the chain as this file describes it.",
  REGISTRY_FULL: "The relayer cannot take more campaigns right now.",
};

export class ApiError extends Error {
  readonly status: number;

  constructor(readonly code: ApiErrorCode) {
    super(MESSAGE[code]);
    this.name = "ApiError";
    this.status = STATUS[code];
  }

  body() {
    return { error: { code: this.code, message: this.message } };
  }
}
