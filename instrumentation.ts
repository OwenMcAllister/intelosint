export function register() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (
    !url ||
    !URL.canParse(url) ||
    !["http:", "https:"].includes(new URL(url).protocol)
  )
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL must be an absolute HTTP(S) URL.",
    );
  if (
    !(
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    )?.trim()
  )
    throw new Error(
      "Set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY.",
    );
}
