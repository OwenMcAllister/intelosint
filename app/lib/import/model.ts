import { z } from "zod";
import * as api from "@/app/lib/dataset-input";
import { actorsCsv } from "./csv";

export const sections = [
  "actors",
  "personas",
  "pgp_keys",
  "persona_keys",
  "links",
  "messages",
] as const;
type Section = (typeof sections)[number];
export const byteCap = 2 * 1024 * 1024;
const name = api.actor.shape.name;
const pair = api.persona.pick({ platform: true, handle: true });
const fingerprint = api.key.shape.fingerprint;
const identity = (...parts: string[]) => JSON.stringify(parts);
export const actorKey = (name: string) => identity("actor", name);
export const personaKey = (p: z.infer<typeof pair>) =>
  identity("persona", p.platform, p.handle);
export const pgpKey = (fp: string) => identity("pgp", fp);
export const attachmentKey = (p: string, k: string) =>
  identity("attachment", p, k);
export const linkKey = (a: string, b: string, type: string) =>
  identity("link", ...[a, b].sort(), type);
export const messageKey = (
  p: string,
  date: string,
  url?: string | null,
  excerpt?: string | null,
) =>
  identity(
    "message",
    p,
    api.postingInstant.parse(date),
    url ?? "",
    excerpt ?? "",
  );
export interface Row {
  section: Section;
  number: number;
  key: string;
  label: string;
  body: object;
  refs: Record<string, string>;
}
function compile(
  section: Section,
  raw: unknown,
): Omit<Row, "section" | "number"> {
  switch (section) {
    case "actors": {
      const body = api.actor.parse(raw);
      return { key: actorKey(body.name), label: body.name, body, refs: {} };
    }
    case "personas": {
      const { actor, ...body } = api.persona
        .omit({ actor_id: true })
        .extend({ actor: name.nullish() })
        .refine(api.validDates, api.dateIssue)
        .parse(raw);
      return {
        key: personaKey(body),
        label: body.platform + " / " + body.handle,
        body,
        refs: actor ? { actor: actorKey(actor) } : {},
      };
    }
    case "pgp_keys": {
      const body = api.key.parse(raw);
      return {
        key: pgpKey(body.fingerprint),
        label: body.fingerprint,
        body,
        refs: {},
      };
    }
    case "persona_keys": {
      const {
        persona,
        fingerprint: fp,
        ...body
      } = api.attachment
        .omit({ pgp_key_id: true })
        .extend({ persona: pair, fingerprint })
        .parse(raw);
      const p = personaKey(persona),
        k = pgpKey(fp);
      return {
        key: attachmentKey(p, k),
        label: persona.handle + " / " + fp,
        refs: { persona: p, fingerprint: k },
        body,
      };
    }
    case "links": {
      const { persona_a, persona_b, ...body } = api.linkEdit
        .extend({ persona_a: pair, persona_b: pair })
        .refine((r) => personaKey(r.persona_a) !== personaKey(r.persona_b), {
          path: ["persona_b"],
          message: "Choose two distinct personas.",
        })
        .parse(raw);
      const a = personaKey(persona_a),
        b = personaKey(persona_b);
      return {
        key: linkKey(a, b, body.link_type),
        label: persona_a.handle + " ↔ " + persona_b.handle,
        body,
        refs: { persona_a: a, persona_b: b },
      };
    }
    case "messages": {
      const { persona, signing_fingerprint, ...body } = api.message
        .omit({ signing_key_id: true })
        .extend({ persona: pair, signing_fingerprint: fingerprint.nullish() })
        .parse(raw);
      const p = personaKey(persona);
      return {
        key: messageKey(p, body.posted_at, body.url, body.excerpt),
        label: persona.handle + " / " + body.posted_at,
        body,
        refs: signing_fingerprint
          ? { persona: p, signing_fingerprint: pgpKey(signing_fingerprint) }
          : { persona: p },
      };
    }
  }
}
function inspect(value: unknown, path: string, section: Section, depth = 0) {
  if (depth > 32) throw Error(path + " exceeds the nesting limit.");
  if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) {
      if (["__proto__", "constructor", "prototype"].includes(k))
        throw Error(path + " contains a forbidden field " + k);
      if (section !== "messages" || depth !== 0 || k !== "metadata")
        inspect(v, path + "." + k.slice(0, 40), section, depth + 1);
    }
}
export function parseFile(source: string, csv = false) {
  const rows: Row[] = [],
    issues: string[] = [],
    seen = new Map<string, number>();
  try {
    if (new TextEncoder().encode(source).length > byteCap)
      throw Error("File exceeds 2 MiB.");
    const text = source.replace(/^\uFEFF/, "");
    const document: unknown = csv ? actorsCsv(text) : JSON.parse(text);
    if (
      document &&
      typeof document === "object" &&
      Object.hasOwn(document, "__proto__")
    )
      throw Error("Forbidden top-level field __proto__.");
    const data = z
      .partialRecord(z.enum(sections), z.array(z.unknown()).max(500))
      .parse(document);
    for (const section of sections)
      (data[section] ?? []).forEach((raw, index) => {
        const number = index + 1,
          prefix = section + " row " + number;
        try {
          inspect(raw, prefix, section);
          const row = compile(section, raw);
          if (seen.has(row.key))
            throw Error(
              "Duplicate " +
                row.label.slice(0, 80) +
                " (row " +
                seen.get(row.key) +
                ").",
            );
          seen.set(row.key, number);
          rows.push({ ...row, section, number });
        } catch (e) {
          for (const issue of problems(e, prefix)) issues.push(issue);
        }
      });
    if (!rows.length && !issues.length)
      issues.push("The file contains no records.");
  } catch (e) {
    issues.push(...problems(e, "File"));
  }
  return { rows, issues };
}
function problems(e: unknown, prefix: string) {
  return e instanceof z.ZodError
    ? e.issues.map((i) => prefix + " " + i.path.join(".") + ": " + i.message)
    : [prefix + ": " + (e instanceof Error ? e.message : "Invalid input.")];
}
export function plan(rows: Row[], live: Map<string, string>) {
  const available = new Set(live.keys());
  return rows.map((row) => {
    const missing = Object.entries(row.refs).filter(
      ([, key]) => !available.has(key),
    );
    const status = missing.length
      ? "blocked"
      : live.has(row.key)
        ? "already exists"
        : "will create";
    if (status !== "blocked") available.add(row.key);
    return {
      row,
      status,
      reason: missing
        .map(([field, key]) => field + " missing " + key.slice(0, 120))
        .join(", "),
    };
  });
}
