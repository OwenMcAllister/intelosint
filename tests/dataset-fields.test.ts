import { expect, it } from "vitest";
import { z } from "zod";
import * as form from "@/app/lib/dataset-input";
import * as api from "@/app/api/dataset-input";
import { usernameSchema } from "@/app/lib/api/validate";
import { parseFile } from "@/app/lib/import/model";

const persona = { platform: "Forum", handle: "Sample" };
const fingerprint = "AB".repeat(20);
const uuid = "e922f852-cf99-4aa3-8dc0-b5bc58318bd7";
const timestamp = "2024-02-29T01:02:03.123456789+01:00";
const strings = [undefined, null, "", " ", " padded ", "line\n two", 0, "\0", "\ud800",
  ...[1, 39, 40, 63, 64, 79, 80, 81, 499, 500, 501, 19200].map(n => "🌍".repeat(n))];
const urls = [...strings, " https://one.example/path ", "http://one.example", "ftp://one.example", "/relative"];
const dates = [...strings, "0000-01-01", "2024-02-29", "2025-02-29"];
const proofs = ["posted_on_profile", "signed_message", "keyserver_only", ...strings];
type Contract = {
  section: string; client: z.ZodType; route: z.ZodType;
  base: Record<string, unknown>; refs?: Record<string, unknown>; fileRefs?: Record<string, unknown>;
  fields: Record<string, unknown[]>;
};
const contracts: Contract[] = [
  { section: "actors", client: form.actor, route: api.actor, base: { name: "One" },
    fields: { name: strings, summary: strings, motivation: ["financial", "other", ...strings],
      aliases: [undefined, null, [], [""], [" one ", "one"], Array(501).fill("a"), [3]] } },
  { section: "personas", client: form.personaCreate, route: api.personaCreate, base: persona,
    fields: { platform: strings, handle: strings, notes: strings, profile_url: urls, avatar_source_url: urls,
      first_seen: dates, last_seen: dates } },
  { section: "pgp_keys", client: form.key, route: api.key, base: { fingerprint },
    fields: { fingerprint: [...strings, ...[39,40,41,63,64,65].map(n => "a".repeat(n)), "0x " + fingerprint],
      armored_key: strings } },
  { section: "persona_keys", client: form.attachment, route: api.attachment, base: { proof: proofs[0] },
    refs: { pgp_key_id: uuid }, fileRefs: { persona, fingerprint }, fields: { proof: proofs, proof_url: urls } },
  { section: "links", client: form.link, route: api.link, base: { rationale: "Evidence", link_type: "other" },
    refs: { persona_a_id: uuid, persona_b_id: "37e96682-daec-406f-acf3-275e65a9c31a" },
    fileRefs: { persona_a: persona, persona_b: { ...persona, handle: "Other" } },
    fields: { rationale: strings, link_type: ["other", "signed_message", ...strings], evidence_url: urls } },
  { section: "messages", client: form.message, route: api.message, base: { posted_at: timestamp }, fileRefs: { persona },
    fields: { posted_at: [timestamp, ...strings], url: urls, excerpt: strings,
      is_pgp_signed: [undefined, true, false, "false", null], metadata: [undefined, null, [], {}, {"": 1},
        { evidence: [false, null, { nested: "ok" }] }, { constructor: true }, { bad: "\0" }] } },
];
for (const c of contracts) {
  it("uses the same field boundaries and canonical values for " + c.section, () => {
    for (const [field, values] of Object.entries(c.fields)) {
      for (const value of values) {
        const input = { ...c.base, [field]: value };
        const client = c.client.safeParse({ ...input, ...c.refs });
        const route = c.route.safeParse({ ...input, ...c.refs });
        const file = parseFile(JSON.stringify({ [c.section]: [{ ...input, ...c.fileRefs }] }));
        expect(route.success, field).toBe(client.success);
        expect(file.issues.length === 0, field).toBe(client.success);
        if (route.success && client.success) {
          expect(route.data).toEqual(client.data);
          expect(Reflect.get(file.rows[0].body, field)).toEqual(Reflect.get(route.data as object, field));
        }
      }
    }
  });
}
it("checks private profile/watch fields and signing references in their supported forms", () => {
  for (const value of strings) {
    expect(api.watchEdit.safeParse({ note: value }).success).toBe(form.watch.safeParse({ note: value }).success);
    expect(usernameSchema.safeParse(value).success).toBe(form.usernameSchema.safeParse(value).success);
  }
  expect(form.usernameSchema.safeParse("🌍".repeat(80)).success).toBe(true);
  expect(form.usernameSchema.safeParse("🌍".repeat(81)).success).toBe(false);
  for (const [key, fp, valid] of [[uuid, fingerprint, true], [null, null, true], ["bad", "bad", false]] as const) {
    expect(api.message.safeParse({ posted_at: timestamp, signing_key_id: key }).success).toBe(valid);
    const file = parseFile(JSON.stringify({ messages: [{ persona, posted_at: timestamp, signing_fingerprint: fp }] }));
    expect(!file.issues.length).toBe(valid);
  }
});

it("enforces controls and the UTF-8 byte budget before natural-key lookup", () => {
  for (const field of [form.actor.shape.name, form.persona.shape.platform, form.persona.shape.handle]) {
    expect(field.parse("  Mixed  Case  ")).toBe("Mixed  Case");
    expect(field.parse("🌍".repeat(300))).toHaveLength(600);
    for (const value of ["🌍".repeat(301), "a\nb", "\ttrim", "x\u0085", "x\u2028y"])
      expect(field.safeParse(value).success).toBe(false);
  }
  expect(form.actor.safeParse({name:"One",aliases:["A\nB"]}).success).toBe(false);
  expect(form.key.safeParse({fingerprint:"\n" + fingerprint}).success).toBe(false);
  expect(parseFile(JSON.stringify({personas:[{...persona,actor:"A\nB"}]})).issues.length).toBeGreaterThan(0);
});

it("stores explicitly empty optional text as null and leaves omitted fields absent", () => {
  for (const [schema,field] of [[form.actor.partial(),"summary"],[form.persona.partial(),"notes"],
    [form.key.partial(),"armored_key"],[form.message.partial(),"excerpt"],[form.watch,"note"]] as const) {
    expect(schema.parse({[field]:""})).toEqual({[field]:null});
    expect(schema.parse({})).toEqual({});
    expect(schema.parse({[field]:"  "})).toEqual({[field]:"  "});
  }
  expect(parseFile('name,summary\nOne,""', true).rows[0]?.body).toMatchObject({summary:null});
});
