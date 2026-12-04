import "server-only";

export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "CAMPAIGN_NOT_FOUND"
  | "FILE_NOT_FOUND"
  | "STORAGE_NOT_CONFIGURED"
  | "UPLOAD_VERIFICATION_FAILED"
  | "FILE_TOO_LARGE"
  | "UNSUPPORTED_FILE_TYPE"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "DATABASE_NOT_CONFIGURED"
  | "INTERNAL_ERROR";

const STATUS_BY_CODE: Record<AppErrorCode, number> = {
  VALIDATION_ERROR: 400,
  CAMPAIGN_NOT_FOUND: 404,
  FILE_NOT_FOUND: 404,
  STORAGE_NOT_CONFIGURED: 503,
  UPLOAD_VERIFICATION_FAILED: 400,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_FILE_TYPE: 415,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  DATABASE_NOT_CONFIGURED: 503,
  INTERNAL_ERROR: 500,
};

/**
 * An expected, user-safe failure. Never put secrets, tokens, or file contents
 * in the message or details.
 */
export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  readonly details: unknown;

  constructor(code: AppErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.details = details;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details: unknown;
  };
}

export function jsonError(error: unknown): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });

  if (isAppError(error)) {
    const details = error.details ?? null;
    if (
      error.code === "RATE_LIMITED" &&
      typeof details === "object" &&
      details !== null &&
      "retryAfterSeconds" in details &&
      typeof (details as { retryAfterSeconds: unknown }).retryAfterSeconds ===
        "number"
    ) {
      headers.set(
        "retry-after",
        String(
          Math.max(
            1,
            Math.ceil(
              (details as { retryAfterSeconds: number }).retryAfterSeconds,
            ),
          ),
        ),
      );
    }

    return new Response(
      JSON.stringify({
        error: {
          code: error.code,
          message: error.message,
          details,
        },
      } satisfies ApiErrorBody),
      { status: error.status, headers },
    );
  }

  console.error(
    "Unhandled API error:",
    error instanceof Error ? error.message : "Unknown error",
  );

  return new Response(
    JSON.stringify({
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Please try again.",
        details: null,
      },
    } satisfies ApiErrorBody),
    { status: 500, headers },
  );
}

export interface ActionError {
  code: string;
  message: string;
}

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ActionError };

export function actionFailure<T>(error: unknown): ActionResult<T> {
  if (isAppError(error)) {
    return {
      ok: false,
      error: { code: error.code, message: error.message },
    };
  }

  console.error(
    "Unhandled server action error:",
    error instanceof Error ? error.message : "Unknown error",
  );

  return {
    ok: false,
    error: {
      code: "INTERNAL_ERROR",
      message: "Something went wrong. Please try again.",
    },
  };
}
