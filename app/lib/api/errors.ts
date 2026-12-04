import "server-only";

import { NextResponse } from "next/server";

import type { ApiError } from "@/app/types/api";
import {
  ConflictError,
  ConstraintError,
  DbError,
  InvalidInputError,
  InvalidReferenceError,
  PermissionError,
} from "@/app/lib/db/errors";

// Every error the API sends has the same shape, from docs/api-endpoints.md:
//   { "error": { "code": "not_found", "message": "Actor not found" } }

export function errorResponse(status: number, code: string, message: string): NextResponse<ApiError> {
  const body: ApiError = {
    error: { code, message },
  };

  return NextResponse.json(body, { status });
}

export function unauthenticated(): NextResponse<ApiError> {
  return errorResponse(401, "unauthenticated", "Sign in to use the API");
}

export function forbidden(): NextResponse<ApiError> {
  return errorResponse(403, "forbidden", "Admins only");
}

export function notFound(what: string): NextResponse<ApiError> {
  return errorResponse(404, "not_found", `${what} not found`);
}

export function validationFailed(message: string): NextResponse<ApiError> {
  return errorResponse(400, "validation_failed", message);
}

/**
 * Turns anything a db function throws into a response. Route handlers wrap
 * their db calls in try/catch and return this from the catch.
 *
 * Database messages can reveal table and constraint names, so only short,
 * fixed messages go to the client; the real error is logged on the server.
 */
export function dbErrorResponse(error: unknown): NextResponse<ApiError> {
  if (error instanceof ConflictError) {
    return errorResponse(409, "conflict", "That already exists");
  }

  if (error instanceof InvalidReferenceError) {
    return errorResponse(400, "invalid_reference", "A referenced record does not exist");
  }

  if (error instanceof ConstraintError || error instanceof InvalidInputError) {
    return errorResponse(400, "validation_failed", error.message);
  }

  if (error instanceof PermissionError) {
    return forbidden();
  }

  if (error instanceof DbError) {
    console.error("Database error:", error.code, error.message);
  } else {
    console.error("Unexpected error:", error);
  }

  return errorResponse(500, "internal", "Something went wrong");
}
