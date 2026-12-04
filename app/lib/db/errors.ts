import "server-only";

import type { PostgrestError } from "@supabase/supabase-js";

/**
 * Errors the db layer throws. Route handlers catch these and turn them into
 * HTTP responses (see lib/api/errors.ts):
 *
 *   ConflictError          -> 409
 *   InvalidReferenceError  -> 400 (or 404, if you prefer)
 *   ConstraintError        -> 400
 *   InvalidInputError      -> 400
 *   PermissionError        -> 403
 *   DatabaseError          -> 500
 *
 * "Not found" is not an error here: functions that look up one row return
 * null, and the route handler decides that means 404.
 */
export class DbError extends Error {
  readonly code: string | null;

  constructor(message: string, code: string | null) {
    super(message);
    this.code = code;
  }
}

/** A unique constraint was violated, e.g. a duplicate actor name. */
export class ConflictError extends DbError {}

/** A foreign key points at a row that does not exist, e.g. a bad actor_id. */
export class InvalidReferenceError extends DbError {}

/** A check constraint failed, e.g. a link from a persona to itself. */
export class ConstraintError extends DbError {}

/** Postgres could not parse a value, e.g. "abc" where a uuid was expected. */
export class InvalidInputError extends DbError {}

/** RLS rejected an insert, e.g. a non-admin creating an actor. */
export class PermissionError extends DbError {}

/** Anything else. Log it; don't show the message to the user. */
export class DatabaseError extends DbError {}

/**
 * Postgres SQLSTATE codes we care about. PostgREST passes them through in
 * `error.code`.
 */
const POSTGRES_ERROR_CODES = {
  uniqueViolation: "23505",
  foreignKeyViolation: "23503",
  checkViolation: "23514",
  invalidTextRepresentation: "22P02",
  insufficientPrivilege: "42501",
} as const;

/** Translates a Supabase error into one of the classes above. */
export function toDbError(error: PostgrestError): DbError {
  const message = error.message;
  const code = error.code;

  switch (code) {
    case POSTGRES_ERROR_CODES.uniqueViolation:
      return new ConflictError(message, code);

    case POSTGRES_ERROR_CODES.foreignKeyViolation:
      return new InvalidReferenceError(message, code);

    case POSTGRES_ERROR_CODES.checkViolation:
      return new ConstraintError(message, code);

    case POSTGRES_ERROR_CODES.invalidTextRepresentation:
      return new InvalidInputError(message, code);

    case POSTGRES_ERROR_CODES.insufficientPrivilege:
      return new PermissionError(message, code);

    default:
      return new DatabaseError(message, code);
  }
}

/**
 * Storage calls return a different error type from table queries, with no
 * SQLSTATE code. Treat any storage failure as a DatabaseError.
 */
export interface StorageFailure {
  message: string;
}

export function toStorageError(error: StorageFailure): DbError {
  return new DatabaseError(`Storage: ${error.message}`, null);
}