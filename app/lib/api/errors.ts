export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}
export function errorResponse(error: unknown): Response {
  const e =
    error instanceof ApiError
      ? error
      : new ApiError(
          500,
          "internal_error",
          "The request could not be completed.",
        );
  return Response.json(
    { error: { code: e.code, message: e.message, field: e.field } },
    { status: e.status, headers: { "Cache-Control": "private, no-store" } },
  );
}
export async function handle(
  action: () => Promise<Response>,
): Promise<Response> {
  try {
    return await action();
  } catch (error) {
    return errorResponse(error);
  }
}
