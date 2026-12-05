import { z } from "zod";
import { ApiError } from "./errors";

export { usernameSchema } from "@/app/lib/dataset-input";
export function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new ApiError(
      400,
      "validation_failed",
      result.error.issues[0].message,
      result.error.issues[0].path[0]?.toString(),
    );
  return result.data;
}
export async function parseBody<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<T> {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    throw new ApiError(415, "unsupported_media_type", "Send application/json.");
  const text = await request.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ApiError(400, "validation_failed", "Expected JSON.");
  }
  // JSON.parse has validated the grammar. Inspect key tokens before returning
  // its last-value-wins object, including escaped spellings of the same key.
  const scopes: Set<string>[] = [];
  for (const token of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)) {
    const value = token[0];
    if (value === "{") scopes.push(new Set());
    else if (value === "}") scopes.pop();
    else if (value.endsWith(":")) {
      const key: string = JSON.parse(value.slice(0, -1));
      const keys = scopes.at(-1)!;
      if (keys.has(key))
        throw new ApiError(
          400,
          "validation_failed",
          "Repeated JSON key: " + key,
          scopes.length > 1 &&
          body &&
          typeof body === "object" &&
          "metadata" in body
            ? "metadata"
            : key,
        );
      keys.add(key);
    }
  }
  return validate(schema, body);
}
export function parseQuery<T>(
  params: URLSearchParams,
  schema: z.ZodType<T>,
): T {
  return validate(schema, Object.fromEntries(params));
}
export function parseUuid(value: string): string {
  return validate(z.uuid(), value);
}
