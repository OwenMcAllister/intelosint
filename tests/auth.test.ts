import { testOrigin } from "./ports";
import { beforeEach, expect, it, vi } from "vitest";
import { signIn, signOut, signUp } from "../app/lib/auth/form-actions";
import { GET as confirm } from "../app/auth/confirm/route";
import { GET as callback } from "../app/auth/callback/route";
import { ApiError, handle } from "../app/lib/api/errors";
import { parseQuery, parseUuid } from "../app/lib/api/validate";
import { z } from "zod";

const api = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  verifyOtp: vi.fn(),
  exchangeCodeForSession: vi.fn(),
}));
const taken = vi.hoisted(() => vi.fn());
vi.mock("../app/lib/db/profiles", () => ({ usernameTaken: taken }));
vi.mock("../app/lib/supabase/server", () => ({
  createClient: async () => ({ auth: api }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error("redirect " + path);
  },
}));
beforeEach(() => {
  vi.resetAllMocks();
  taken.mockResolvedValue(false);
});
function signupForm() {
  return {
    email: "fake@example.test",
    password: "localpassword",
    username: "fixture",
    next: "/settings",
  };
}
it("sends the chosen username and handles both confirmation modes", async () => {
  api.signUp
    .mockResolvedValueOnce({ data: { session: null } })
    .mockResolvedValueOnce({ data: { session: {} } });
  expect(await signUp(signupForm())).toEqual({
    ok: true,
    needsEmailConfirmation: true,
  });
  expect(api.signUp.mock.calls[0][0].options.data.username).toBe("fixture");
  expect(await signUp(signupForm())).toEqual({ ok: true });
});
it("rejects taken usernames before signup and handles concurrent reservations", async () => {
  taken.mockResolvedValueOnce(true);
  expect(await signUp(signupForm())).toEqual({
    ok: false,
    field: "username",
    message: "That username is taken.",
  });
  expect(api.signUp).not.toHaveBeenCalled();
  taken.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  api.signUp.mockResolvedValue({ error: { message: "database error" } });
  expect(await signUp(signupForm())).toEqual({
    ok: false,
    field: "username",
    message: "That username is taken.",
  });
});
it("signs in and signs out through the SDK", async () => {
  api.signInWithPassword.mockResolvedValue({ error: null });
  expect(await signIn(signupForm())).toEqual({ ok: true });
  api.signOut.mockResolvedValue({ error: null });
  await expect(signOut()).rejects.toThrow("redirect /login");
});
it("verifies token hashes and exchanges codes before redirecting", async () => {
  api.verifyOtp.mockResolvedValue({ error: null });
  api.exchangeCodeForSession.mockResolvedValue({ error: null });
  const base = testOrigin;
  for (const [handler, query] of [
    [confirm, "type=email&token_hash=fixture"],
    [callback, "code=fixture"],
  ] as const) {
    const success = await handler(
      new Request(base + "/?" + query + "&next=/watchlist"),
    );
    expect(success.headers.get("location")).toBe("/watchlist");
    const failure = await handler(new Request(base));
    expect(failure.headers.get("location")).toContain("/login?error=");
  }
  expect(api.verifyOtp).toHaveBeenCalledWith({
    type: "email",
    token_hash: "fixture",
  });
  expect(api.exchangeCodeForSession).toHaveBeenCalledWith("fixture");
});
it("redacts unexpected errors and validates UUIDs and query fields", async () => {
  const response = await handle(async () => {
    throw new Error("internal detail");
  });
  expect(response.status).toBe(500);
  expect(JSON.stringify(await response.json())).not.toContain(
    "internal detail",
  );
  expect(() => parseUuid("typo")).toThrow(ApiError);
  expect(
    parseQuery(new URLSearchParams("q=foo"), z.object({ q: z.string() })),
  ).toEqual({ q: "foo" });
});
