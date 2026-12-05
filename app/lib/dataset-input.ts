import { z } from "zod";
import { Constants } from "@/app/types/database";
import { normalizeFingerprint } from "@/app/lib/fingerprint";

const enums = Constants.public.Enums;
const text = z.string().regex(/^[^\u0000\uD800-\uDFFF]*$/u, "Invalid Unicode text.");
const emptyToNull = (value: string | null | undefined) => value === "" ? null : value;
export const nullableText = text.nullable().transform(value => value === "" ? null : value);
const optionalText = nullableText.optional();
const name = text.trim().min(1);
const singleLine = text.regex(/^[^\p{Cc}\u2028\u2029]*$/u, "Remove control characters and line breaks.");
const naturalKey = singleLine.pipe(name).refine(
  value => new TextEncoder().encode(value).length <= 1200, "Use at most 1200 UTF-8 bytes.",
);
// Keep existing well-formed source spelling. WHATWG parsing also accepts IDNs,
// escaped paths and other browser URL spellings, which we store in ASCII URL form.
const storedUrl = /^https?:\/\/(?:[^/?#@\s]+@)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::[0-9]{1,5})?(?:[/?#][^\s]*)?$/i;
const httpAddress = text.pipe(z.httpUrl()).transform(value =>
  storedUrl.test(value) ? value : new URL(value).href);
export const url = z.union([z.literal("").transform(() => null), httpAddress]).nullish();
const flag = z
  .enum(["true", "false"])
  .transform((s) => s === "true")
  .optional();
export const actor = z.strictObject({
  name: naturalKey,
  aliases: z.array(naturalKey).optional(),
  motivation: z.enum(enums.actor_motivation).optional(),
  summary: optionalText,
});
const observedDate = z.iso.date().refine(value => !value.startsWith("0000"), "Use a year from 0001 to 9999.").nullish();
export const persona = z.strictObject({
  handle: naturalKey,
  platform: naturalKey,
  actor_id: z.uuid().nullish(),
  profile_url: url,
  avatar_source_url: url,
  avatar_url: url,
  first_seen: observedDate,
  last_seen: observedDate,
  notes: optionalText,
});
export function personaInput<
  T extends { avatar_url?: string | null; avatar_source_url?: string | null },
>({ avatar_url, ...rest }: T) {
  return avatar_url === undefined
    ? rest
    : { ...rest, avatar_source_url: rest.avatar_source_url ?? avatar_url };
}
export const key = z.strictObject({
  fingerprint: singleLine
    .transform(normalizeFingerprint)
    .pipe(z.string().regex(/^(?:[0-9A-F]{40}|[0-9A-F]{64})$/, "Enter 40 or 64 hexadecimal digits.")),
  armored_key: optionalText,
});
export const attachment = z.strictObject({
  pgp_key_id: z.uuid(),
  proof: z.enum(enums.key_proof),
  proof_url: url,
});
export const linkEdit = z.strictObject({
  rationale: name,
  link_type: z.enum(enums.link_type),
  evidence_url: url,
});
export const link = linkEdit
  .extend({ persona_a_id: z.uuid(), persona_b_id: z.uuid() })
  .refine(
    (l) => l.persona_a_id.toLowerCase() !== l.persona_b_id.toLowerCase(),
    "Choose two distinct personas.",
  );
// Discard digits below PostgreSQL's microsecond resolution before converting the zone.
export const postingInstant = z.iso.datetime({ offset: true }).refine(value => !value.startsWith("0000"), "Use a year from 0001 to 9999.").transform(value => {
  const fraction = (value.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0").slice(0, 6);
  const seconds = new Date(value.replace(/\.\d+/, "")).toISOString().slice(0, -5);
  return seconds + "." + fraction + "Z";
}).pipe(z.iso.datetime().refine(value => !value.startsWith("0000"), "Use a UTC year from 0001 to 9999."));
// Keep JSONB inputs representable in Postgres and safe to traverse in the import editor.
function validMetadata(value: unknown, depth = 1): boolean {
  if (depth > 32) return false;
  if (typeof value === "string") return text.safeParse(value).success;
  if (value === null || typeof value !== "object") return true;
  return Object.entries(value).every(([key, child]) =>
    !["__proto__", "constructor", "prototype"].includes(key) &&
    text.safeParse(key).success && validMetadata(child, depth + 1));
}
const metadata = z.unknown().refine(value => validMetadata(value), "Unsupported metadata key, text or depth.")
  .pipe(z.record(z.string(), z.json()));
export const message = z.strictObject({
  posted_at: postingInstant,
  url,
  excerpt: text
    .refine((s) => [...s].length <= 500, "Excerpt exceeds 500 characters.")
    .nullish().transform(emptyToNull),
  is_pgp_signed: z.boolean().optional(),
  signing_key_id: z.uuid().nullish(),
  metadata: metadata.optional(),
});
export const watch = z.strictObject({ note: optionalText });
export const actorFilter = z.object({
  q: z.string().optional(),
  motivation: z.enum(enums.actor_motivation).optional(),
});
export const personaFilter = z.object({
  q: z.string().optional(),
  actor_id: z.uuid().optional(),
  platform: z.string().optional(),
  unattributed: flag,
});
export const linkFilter = z.object({
  persona_id: z.uuid().optional(),
  link_type: z.enum(enums.link_type).optional(),
});
export const messageFilter = z.object({ signed: flag });
export const keyFilter = z.object({ fingerprint: z.string().optional() });
export const searchFilter = z.object({ q: z.string().trim().min(2) });
export const validDates = (p: {
  first_seen?: string | null;
  last_seen?: string | null;
}) => !p.first_seen || !p.last_seen || p.first_seen <= p.last_seen;
export const dateIssue = {
  path: ["last_seen"],
  message: "Last seen must be on or after First seen.",
};
export const personaCreate = persona.refine(validDates, dateIssue);
export const usernameSchema = text
  .trim()
  .min(1)
  .refine(value => [...value].length <= 80, "Use 1 to 80 characters.")
  .refine(
    (value) =>
      !Array.from(value).some((char) => {
        const code = char.codePointAt(0)!;
        return code < 32 || (code >= 127 && code <= 159);
      }),
    "Username contains a control character.",
  );
