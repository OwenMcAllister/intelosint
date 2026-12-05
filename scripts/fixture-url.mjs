/** Fixture credentials may be provisioned only on a literal loopback address. */
export function localFixtureUrl(value) {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !["127.0.0.1", "[::1]"].includes(url.hostname)
  )
    throw new Error("Expected local Supabase");
  return url.href;
}
