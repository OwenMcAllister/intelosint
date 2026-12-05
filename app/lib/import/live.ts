import { getPersona } from "../api-client/personas";
import { listLinks } from "../api-client/links";
import { listMessages } from "../api-client/messages";
import { ApiError, fetcher } from "../api-client/fetcher";
import {
  pgpKey,
  attachmentKey,
  linkKey,
  messageKey,
  sections,
  type Row,
} from "./model";

async function pages<T>(
  read: (page: { limit: number; offset: number }) => Promise<T[]>,
) {
  const all: T[] = [];
  for (let offset = 0; ; offset += 100) {
    const batch = await read({ offset, limit: 100 });
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}
async function pool<T>(items: T[], work: (item: T) => Promise<void>) {
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, items.length) }, async () => {
      while (index < items.length) await work(items[index++]);
    }),
  );
}
export async function snapshot(rows: Row[]) {
  const live = new Map<string, string>(),
    personas = new Map<string, string>();
  const keys = [
    ...new Set(rows.flatMap((r) => [r.key, ...Object.values(r.refs)])),
  ];
  const wanted = keys.flatMap<Record<string, string>>((key) => {
    const [kind, a, b] = JSON.parse(key);
    if (kind === "persona") return [{ kind, platform: a, handle: b }];
    if (kind === "actor") return [{ kind, name: a }];
    if (kind === "pgp") return [{ kind, fingerprint: a }];
    return [];
  });
  for (let i = 0; i < wanted.length; i += 100) {
    for (const [key, id] of await fetcher<[string, string][]>(
      "/api/import/lookup",
      "POST",
      wanted.slice(i, i + 100),
    )) {
      live.set(key, id);
      if (JSON.parse(key)[0] === "persona") personas.set(id, key);
    }
  }
  const endpoints = new Set(
    rows
      .filter((r) => r.section === "links")
      .map((r) => live.get(r.refs.persona_a))
      .filter((id) => id !== undefined),
  );
  await pool([...endpoints], async (persona_id) => {
    for (const l of await pages((page) => listLinks({ ...page, persona_id }))) {
      const a = personas.get(l.source_persona_id),
        b = personas.get(l.target_persona_id);
      if (a && b) live.set(linkKey(a, b, l.link_type), l.id);
    }
  });
  for (const section of ["messages", "persona_keys"]) {
    const refs = new Set(
      rows.filter((r) => r.section === section).map((r) => r.refs.persona),
    );
    await pool([...refs], async (p) => {
      const id = live.get(p);
      if (!id) return;
      if (section === "messages")
        for (const m of await pages((page) => listMessages(id, page)))
          live.set(messageKey(p, m.posted_at, m.url, m.excerpt), m.id);
      else
        for (const k of (await getPersona(id)).pgp_keys)
          live.set(attachmentKey(p, pgpKey(k.fingerprint)), id);
    });
  }
  return live;
}
function request(row: Row, ids: Map<string, string>) {
  const ref = (field: string) => ids.get(row.refs[field]);
  switch (row.section) {
    case "actors":
      return { path: "/api/actors", body: row.body };
    case "pgp_keys":
      return { path: "/api/pgp-keys", body: row.body };
    case "personas":
      return {
        path: "/api/personas",
        body: { ...row.body, actor_id: ref("actor") },
      };
    case "persona_keys":
      return {
        path: "/api/personas/" + ref("persona") + "/pgp-keys",
        body: { ...row.body, pgp_key_id: ref("fingerprint") },
      };
    case "links":
      return {
        path: "/api/links",
        body: {
          ...row.body,
          persona_a_id: ref("persona_a"),
          persona_b_id: ref("persona_b"),
        },
      };
    case "messages":
      return {
        path: "/api/personas/" + ref("persona") + "/messages",
        body: {
          ...row.body,
          import_deduplicate: true,
          signing_key_id: ref("signing_fingerprint"),
        },
      };
  }
}
export interface Outcome {
  section: Row["section"];
  number: number;
  label: string;
  status: "created" | "skipped-duplicate" | "failed" | "cancelled" | "not-attempted";
  message?: string;
  href?: string;
}
export async function run(
  rows: Row[],
  initial: Map<string, string>,
  cancel: AbortSignal,
  report: (result: Outcome) => void,
) {
  const remaining = new Set(rows);
  const lookup = async (requested: Row[]) => {
    try {
      return await snapshot(requested);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Lookup failed.";
      for (const {section, number, label} of remaining)
        report({section, number, label, status: "not-attempted", message});
      throw error;
    }
  };
  const ids = new Map(initial);
  const messages = rows.filter((r) => r.section === "messages");
  if (messages.length && !cancel.aborted) {
    for (const r of messages) ids.delete(r.key);
    for (const [key, id] of await lookup(messages)) ids.set(key, id);
  }
  for (const section of sections) {
    const conflicts: Row[] = [];
    await pool(
      rows.filter((r) => r.section === section),
      async (row) => {
        remaining.delete(row);
        const base = { section, number: row.number, label: row.label };
        if (cancel.aborted) return report({ ...base, status: "cancelled" });
        if (ids.has(row.key))
          return report({ ...base, status: "skipped-duplicate" });
        const missing = Object.entries(row.refs).find(
          ([, key]) => !ids.has(key),
        );
        if (missing)
          return report({
            ...base,
            status: "failed",
            message:
              "Blocked by " + missing[0] + " " + missing[1].slice(0, 120),
          });
        try {
          const { path, body } = request(row, ids);
          const result = await fetcher<{ id?: string; persona_id?: string }>(
            path,
            "POST",
            body,
          );
          const id = result.id ?? result.persona_id!;
          ids.set(row.key, id);
          const href =
            section === "actors"
              ? "/actors/" + id
              : section === "pgp_keys"
                ? "/pgp-keys/" + id
                : "/personas/" +
                  (section === "personas"
                    ? id
                    : ids.get(row.refs.persona ?? row.refs.persona_a));
          report({ ...base, status: "created", href });
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) {
            if (["actors", "personas", "pgp_keys"].includes(section))
              conflicts.push(row);
            report({
              ...base,
              status: "skipped-duplicate",
              message: e.message,
            });
          } else
            report({
              ...base,
              status: "failed",
              message: e instanceof Error ? e.message : "Request failed.",
            });
        }
      },
    );
    // Resolve racing inserts together before dependents start.
    if (conflicts.length && !cancel.aborted) {
      const current = await lookup(conflicts);
      for (const row of conflicts) {
        const id = current?.get(row.key);
        if (id) ids.set(row.key, id);
      }
    }
  }
}
