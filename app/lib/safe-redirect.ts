// The proxy sends signed-out visitors to /login?next=/the/page/they/wanted.
// After sign-in, the login page sends them back to `next`.
//
// Anyone can craft a link with their own `next`, so it must be checked:
// /login?next=https://evil.example or /login?next=//evil.example would
// otherwise bounce a freshly signed-in user to an attacker's site (an "open
// redirect"), which is a classic phishing trick.
//
// Only same-site paths are allowed: a single leading "/" followed by
// something other than "/" or "\" (browsers treat "/\evil.example" like
// "//evil.example").

const DEFAULT_DESTINATION = "/actors";

export function toSafeRedirectPath(next: string | null | undefined): string {
  if (next === null || next === undefined) {
    return DEFAULT_DESTINATION;
  }

  const startsWithOneSlash = next.startsWith("/") && !next.startsWith("//");
  const hasBackslash = next.includes("\\");

  if (!startsWithOneSlash || hasBackslash) {
    return DEFAULT_DESTINATION;
  }

  return next;
}
