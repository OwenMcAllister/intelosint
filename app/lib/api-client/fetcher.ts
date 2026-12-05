export { ApiError } from "../api/errors";
import { ApiError } from "../api/errors";
export type Transport = (path: string, init?: RequestInit) => Promise<Response>;
export function queryString(params: object) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== undefined) query.set(key, String(value));
  return query.size ? "?" + query : "";
}
export async function fetcher<T>(
  path: string,
  method: string,
  body?: unknown,
  send: Transport = fetch,
): Promise<T> {
  const multipart = body instanceof FormData;
  const response = await send(path, {
    method,
    headers:
      body !== undefined && !multipart
        ? { "Content-Type": "application/json" }
        : undefined,
    body: multipart ? body : JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      data?.error?.code ?? "request_failed",
      data?.error?.message ?? "Request failed.",
      data?.error?.field,
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}
