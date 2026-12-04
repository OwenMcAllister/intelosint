// Reads the two public Supabase settings, with a clear error if either is
// missing, instead of a confusing failure deep inside the Supabase client.
//
// Each variable is written out literally (process.env.NEXT_PUBLIC_...).
// Next.js copies NEXT_PUBLIC_ values into the browser bundle by finding those
// exact expressions, so a dynamic lookup like process.env[name] would be
// undefined in the browser.
//
// Both values are public by design. The publishable key (sb_publishable_...)
// or the legacy anon key only lets requests in; RLS decides what they can do.
// Never put the secret or service-role key in a NEXT_PUBLIC_ variable.

export interface SupabaseSettings {
  url: string;
  publishableKey: string;
}

export function readSupabaseSettings(): SupabaseSettings {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (url === undefined || url === "") {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set. Add it to .env.local.");
  }

  if (publishableKey === undefined || publishableKey === "") {
    throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set. Add it to .env.local.");
  }

  return { url, publishableKey };
}
