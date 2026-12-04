import "server-only";

import type { NextResponse } from "next/server";

import type { ApiError, Uuid } from "@/app/types/api";
import type { DbClient } from "@/app/lib/db/shared";
import { createClient } from "@/app/lib/supabase/server";

import { errorResponse, forbidden, unauthenticated } from "./errors";

// The first line of every route handler. Usage:
//
//   export async function POST(request: NextRequest) {
//     const auth = await requireAdmin();
//
//     if (!auth.ok) {
//       return auth.response;
//     }
//
//     const actor = await createActor(auth.supabase, input);
//     ...
//   }
//
// These checks are what the API promises (401 / 403). RLS enforces the same
// rules again inside the database, so a missed check here still can't leak
// or change data; it would just return an empty result instead of a 403.

export interface AuthorizedRequest {
  ok: true;
  supabase: DbClient;
  userId: Uuid;
}

export interface RejectedRequest {
  ok: false;
  response: NextResponse<ApiError>;
}

export type AuthResult = AuthorizedRequest | RejectedRequest;

/** Any signed-in user. 401 otherwise. */
export async function requireUser(): Promise<AuthResult> {
  const supabase = await createClient();

  // getClaims verifies the token's signature. Never use getSession() here:
  // it trusts whatever is in the cookie.
  const { data, error } = await supabase.auth.getClaims();

  if (error !== null || data === null) {
    return { ok: false, response: unauthenticated() };
  }

  const userId = data.claims.sub;

  if (typeof userId !== "string" || userId === "") {
    return { ok: false, response: unauthenticated() };
  }

  return { ok: true, supabase, userId };
}

/** A signed-in admin. 401 if signed out, 403 if signed in but not an admin. */
export async function requireAdmin(): Promise<AuthResult> {
  const auth = await requireUser();

  if (!auth.ok) {
    return auth;
  }

  // Ask the database, using the same is_admin() function the RLS policies
  // use, so the API and the database can never disagree about who is admin.
  const { data: isAdmin, error } = await auth.supabase.rpc("is_admin");

  if (error !== null) {
    console.error("is_admin check failed:", error.message);
    return { ok: false, response: errorResponse(500, "internal", "Something went wrong") };
  }

  if (isAdmin !== true) {
    return { ok: false, response: forbidden() };
  }

  return auth;
}
