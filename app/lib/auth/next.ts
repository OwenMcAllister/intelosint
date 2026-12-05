export function safeNext(input: unknown): string {
  if (
    typeof input !== "string" ||
    !input.startsWith("/") ||
    input.startsWith("//") ||
    /[\\\s]/.test(input)
  )
    return "/";
  const url = new URL(input, "http://local.invalid");
  if (
    url.pathname.startsWith("//") ||
    ["/login", "/signup"].includes(url.pathname) ||
    url.pathname.startsWith("/auth/")
  )
    return "/";
  return url.pathname + url.search + url.hash;
}
