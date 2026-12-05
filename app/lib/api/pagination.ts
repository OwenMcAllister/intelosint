import { z } from "zod";
import { validate } from "./validate";

export function parsePagination(params: URLSearchParams) {
  const integer = z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().nonnegative());
  const limit = validate(
    integer.pipe(z.number().positive()),
    params.get("limit") ?? "25",
  );
  const offset = validate(integer, params.get("offset") ?? "0");
  return { limit: Math.min(limit, 100), offset };
}
