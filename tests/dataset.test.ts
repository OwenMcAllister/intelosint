import { postingInstant } from "../app/lib/dataset-input";
import { countPersonas } from "../app/lib/db/personas";
import { watchlistPage } from "../app/lib/db/watchlist-feed";
import { beforeAll, afterAll, it, expect } from "vitest";
import { createTestUser } from "./users";
import { testOrigin } from "./ports";
import * as actors from "../app/lib/api-client/actors";
import * as personas from "../app/lib/api-client/personas";
import * as keys from "../app/lib/api-client/pgp-keys";
import * as links from "../app/lib/api-client/links";
import * as messages from "../app/lib/api-client/messages";
import * as watch from "../app/lib/api-client/watchlist";
import * as dashboard from "../app/lib/db/dashboard";
import { searchRecords } from "../app/lib/api-client/search";
import { normalizeFingerprint } from "../app/lib/db/pgp-keys";
import sharp from "sharp";

let admin: Awaited<ReturnType<typeof createTestUser>>, member: typeof admin;
const prefix = "b-" + crypto.randomUUID();
const missing = crypto.randomUUID();
beforeAll(async () => {
  admin = await createTestUser(true);
  member = await createTestUser();
});
afterAll(async () => {
  if (admin) {
    await admin.client.from("personas").delete().eq("platform", prefix);
    await admin.client.from("pgp_keys").delete().eq("armored_key", prefix);
    await admin.client
      .from("threat_actors")
      .delete()
      .like("name", prefix + "%");
  }
  await Promise.all([admin?.cleanup(), member?.cleanup()]);
});
it("normalizes fingerprint presentation", () => {
  expect(normalizeFingerprint(" 0x ab CD ")).toBe("ABCD");
});
const paths: Record<string, string[]> = {
  actors: ["GET", "POST"],
  ["actors/" + missing]: ["GET", "PATCH", "DELETE"],
  ["actors/" + missing + "/graph"]: ["GET"],
  personas: ["GET", "POST"],
  ["personas/" + missing]: ["GET", "PATCH", "DELETE"],
  ["personas/" + missing + "/avatar"]: ["PUT", "DELETE"],
  ["personas/" + missing + "/messages"]: ["GET", "POST"],
  ["messages/" + missing]: ["PATCH", "DELETE"],
  ["personas/" + missing + "/pgp-keys"]: ["POST"],
  ["personas/" + missing + "/pgp-keys/" + missing]: ["DELETE"],
  "pgp-keys": ["GET", "POST"],
  ["pgp-keys/" + missing]: ["GET", "PATCH", "DELETE"],
  links: ["GET", "POST"],
  ["links/" + missing]: ["PATCH", "DELETE"],
  watchlist: ["GET"],
  ["watchlist/" + missing]: ["PUT", "DELETE"],
  search: ["GET"],
};
it("enforces authentication on every route and the admin role on shared writes", async () => {
  for (const [path, methods] of Object.entries(paths))
    for (const method of methods) {
      const url = "/api/" + path;
      expect((await fetch(testOrigin + url, { method })).status, path).toBe(
        401,
      );
      if (method !== "GET" && !path.startsWith("watchlist"))
        expect((await member.fetch(url, { method })).status, path).toBe(403);
    }
}, 120000);
it("serves related records, private watchlists, graph candidates and message activity", async () => {
  const send = async (path: string, init?: RequestInit) => {
      const response = await admin.fetch(path, init);
      if (response.ok)
        expect(response.status).toBe(
          init?.method === "DELETE" ? 204 : init?.method === "POST" ? 201 : 200,
        );
      return response;
    },
    view = member.fetch;
  const alias = prefix + "%_,()";
  const a = await actors.createActor(
    { name: prefix + "-A", aliases: [alias], motivation: "other" },
    send,
  );
  const b = await actors.createActor(
    { name: prefix + "-B", aliases: [alias], motivation: "other" },
    send,
  );
  expect(a).toMatchObject({ persona_count: 0, on_watchlist: false });
  await expect(
    actors.createActor({ name: a.name }, send),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await actors.updateActor(a.id, { summary: "updated" }, send),
  ).toMatchObject({ summary: "updated" });
  expect(
    (
      await actors.listActors(
        { q: alias.toUpperCase(), motivation: "other", offset: 1, limit: 1 },
        view,
      )
    ).map((a) => a.id),
  ).toEqual([b.id]);
  expect((await searchRecords(alias, view)).actors).toHaveLength(2);
  await expect(searchRecords("x", view)).rejects.toMatchObject({
    status: 400,
    code: "validation_failed",
  });
  const p = await personas.createPersona(
    { actor_id: a.id, handle: "alias:" + alias, platform: prefix },
    send,
  );
  const candidate = await personas.createPersona(
    { handle: prefix, platform: prefix },
    send,
  );
  await expect(
    personas.createPersona({ handle: prefix, platform: prefix }, send),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await personas.listPersonas(
      { q: "%_,()", actor_id: a.id, platform: prefix },
      view,
    ),
  ).toMatchObject([{ id: p.id }]);
  expect(
    await personas.listPersonas({ unattributed: true, platform: prefix }, view),
  ).toMatchObject([{ id: candidate.id }]);
  expect(
    await countPersonas(member.client, {
      q: prefix,
      platform: prefix,
      unattributed: true,
    }),
  ).toBe(1);
  for (const q of [alias, "alias:" + alias])
    expect((await searchRecords(q, view)).personas).toMatchObject([
      { id: p.id },
    ]);
  const fp = crypto.randomUUID().replaceAll("-", "") + "aabbccdd";
  const k = await keys.createPgpKey(
    { fingerprint: fp, armored_key: prefix },
    send,
  );
  expect(k.fingerprint).toBe(fp.toUpperCase());
  await expect(
    keys.createPgpKey({ fingerprint: fp }, send),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    keys.createPgpKey({ fingerprint: "ABCD" }, send),
  ).rejects.toMatchObject({ status: 400 });
  for (const q of [fp, "0x " + fp.slice(-16).match(/.{4}/g)!.join(" ")])
    expect((await searchRecords(q, view)).pgp_keys).toMatchObject([
      { id: k.id },
    ]);
  expect(await keys.listPgpKeys({ fingerprint: fp }, view)).toMatchObject([
    { id: k.id },
  ]);
  const attachment = { pgp_key_id: k.id, proof: "posted_on_profile" as const };
  for (const id of [p.id, candidate.id])
    expect(await keys.attachPgpKey(id, attachment, send)).toMatchObject({
      persona_id: id,
      fingerprint: k.fingerprint,
    });
  await expect(keys.attachPgpKey(p.id, attachment, send)).rejects.toMatchObject(
    { status: 409 },
  );
  expect((await keys.getPgpKey(k.id, view)).personas).toHaveLength(2);
  const pair = {
    persona_a_id: candidate.id,
    persona_b_id: p.id,
    link_type: "other" as const,
    rationale: "test",
  };
  const l = await links.createLink(pair, send);
  await expect(
    links.createLink({ ...pair, persona_b_id: candidate.id }, send),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    links.createLink(
      { ...pair, persona_a_id: p.id, persona_b_id: candidate.id },
      send,
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    links.createLink({ ...pair, persona_b_id: missing }, send),
  ).rejects.toMatchObject({ status: 404 });
  expect(
    await links.updateLink(l.id, { rationale: "verified" }, send),
  ).toMatchObject({ rationale: "verified" });
  expect(
    await links.listLinks({ persona_id: p.id, link_type: "other" }, view),
  ).toMatchObject([{ id: l.id }]);
  expect(await personas.getPersona(p.id, view)).toMatchObject({
    links: [{ id: l.id }],
    pgp_keys: [{ fingerprint: k.fingerprint }],
  });
  const graph = await actors.getActorGraph(a.id, view);
  expect(await actors.getActorGraph(a.id.toUpperCase(), view)).toEqual(graph);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      link_id: l.id,
      rationale: "verified",
      evidence_url: null,
    }),
  );
  await personas.updatePersona(p.id, { first_seen: "2025-02-01" }, send);
  await expect(
    personas.updatePersona(p.id, { last_seen: "2025-01-01" }, send),
  ).rejects.toMatchObject({ status: 400 });
  expect(graph.nodes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: p.id, attributed: true }),
      expect.objectContaining({ id: candidate.id, attributed: false }),
    ]),
  );
  expect(graph.edges).toHaveLength(2);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({ kind: "shared_key", fingerprint: k.fingerprint }),
  );
  expect(
    await watch.upsertWatchlist(a.id, { note: "private" }, view),
  ).toMatchObject({
    actor: { id: a.id, on_watchlist: true, persona_count: 1 },
    note: "private",
  });
  expect(await watch.upsertWatchlist(a.id, {}, view)).toMatchObject({
    note: "private",
  });
  expect(await watch.upsertWatchlist(a.id, { note: null }, view)).toMatchObject(
    { note: null },
  );
  expect(await watch.listWatchlist({}, view)).toMatchObject([
    { actor: { id: a.id, on_watchlist: true } },
  ]);
  for (const sort of ["added", "activity", "name"] as const) {
    expect(
      await watchlistPage(member.client, member.id, sort, 100),
    ).toMatchObject({
      total: 1,
      offset: 0,
      entries: [{ actor: { id: a.id } }],
    });
  }
  expect(await watch.listWatchlist({}, send)).toEqual([]);
  expect(
    (await admin.client.from("watchlist").select().eq("user_id", member.id))
      .data,
  ).toEqual([]);
  expect(await actors.getActor(a.id, view)).toMatchObject({
    on_watchlist: true,
    persona_count: 1,
    personas: [{ id: p.id }],
  });
  expect(await actors.getActor(a.id, send)).toMatchObject({
    on_watchlist: false,
  });
  expect((await searchRecords(alias, view)).actors[0].on_watchlist).toBe(true);
  await expect(watch.upsertWatchlist(missing, {}, view)).rejects.toMatchObject({
    status: 404,
  });
  const post = { posted_at: "2025-01-01T00:00:00Z" };
  const m = await messages.createMessage(p.id, post, send);
  const signed = await messages.createMessage(
    p.id,
    {
      posted_at: "2025-01-02T00:00:00Z",
      is_pgp_signed: true,
      signing_key_id: k.id,
    },
    send,
  );
  expect(
    await messages.listMessages(p.id, { signed: true }, view),
  ).toMatchObject([{ id: signed.id }]);
  expect(
    await messages.listMessages(p.id, { offset: 1, limit: 1 }, view),
  ).toMatchObject([{ id: m.id }]);
  await expect(
    messages.createMessage(p.id, { ...post, excerpt: "x".repeat(501) }, send),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    messages.createMessage(p.id, { ...post, signing_key_id: missing }, send),
  ).rejects.toMatchObject({ status: 404 });
  for (const rows of [
    await dashboard.listActorMessages(member.client, a.id),
    await dashboard.listWatchedMessages(member.client, member.id),
  ])
    expect(rows[0]).toMatchObject({
      id: signed.id,
      actor: { id: a.id },
      persona: { id: p.id },
    });
  expect(await dashboard.listActorLinks(member.client, a.id)).toMatchObject([
    { source: { id: candidate.id }, target: { id: p.id } },
  ]);
  expect(await dashboard.listPlatforms(member.client)).toContainEqual({
    platform: prefix,
    count: 2,
  });
  expect(
    (await dashboard.getDatasetCounts(member.client)).actors,
  ).toBeGreaterThan(1);
  expect(await dashboard.getMotivationBreakdown(member.client)).toHaveLength(5);
  expect(
    await dashboard.listRecentlyUpdatedActors(member.client, { limit: 1 }),
  ).toHaveLength(1);
  const file = (bytes: Uint8Array<ArrayBuffer>) =>
    new File([bytes], "x.png", { type: "image/png" });
  await expect(
    personas.putPersonaAvatar(p.id, file(Uint8Array.of(0)), undefined, send),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    personas.putPersonaAvatar(
      p.id,
      file(new Uint8Array(4194305)),
      undefined,
      send,
    ),
  ).rejects.toMatchObject({ status: 400 });
  const orphan = await admin.client.storage
    .from("persona-avatars")
    .upload(
      p.id + "/interrupted.png",
      new Blob(["old"], { type: "image/png" }),
    );
  expect(orphan.error).toBeNull();
  for (const byte of [1, 2]) {
    const saved = await personas.putPersonaAvatar(
      p.id,
      new File(
        [
          new Uint8Array(
            await sharp({
              create: {
                width: 1,
                height: 1,
                channels: 3,
                background: { r: byte, g: 0, b: 0 },
              },
            })
              .png()
              .toBuffer(),
          ),
        ],
        "x.png",
        { type: "application/octet-stream" },
      ),
      "https://example.test/x",
      send,
    );
    await expect(
      personas.putPersonaAvatar(
        p.id,
        file(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)),
        undefined,
        send,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect((await personas.getPersona(p.id, view)).avatar_sha256).toBe(
      saved.avatar_sha256,
    );
    expect(saved.avatar_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect((await fetch(saved.avatar_url!)).ok).toBe(true);
    expect(
      (await admin.client.storage.from("persona-avatars").list(p.id)).data,
    ).toHaveLength(1);
  }
  expect(
    (await actors.getActorGraph(a.id, view)).nodes.find((n) => n.id === p.id)
      ?.avatar_url,
  ).toBeTruthy();
  await personas.deletePersonaAvatar(p.id, send);
  expect(await personas.getPersona(p.id, view)).toMatchObject({
    avatar_url: null,
    avatar_source_url: null,
    avatar_sha256: null,
  });
  expect(
    (await admin.client.storage.from("persona-avatars").list(p.id)).data,
  ).toHaveLength(0);
  await messages.deleteMessage(m.id, send);
  await keys.detachPgpKey(candidate.id, k.id, send);
  await links.deleteLink(l.id, send);
  await links.createLink(pair, send);
  await watch.deleteWatchlist(a.id, view);
  await watch.deleteWatchlist(a.id, view);
  expect(
    await personas.updatePersona(p.id, { actor_id: null }, send),
  ).toMatchObject({ actor_id: null });
  await personas.updatePersona(p.id, { actor_id: a.id }, send);
  await actors.deleteActor(a.id, send);
  expect(await personas.getPersona(p.id, view)).toMatchObject({
    actor_id: null,
  });
  await personas.deletePersona(p.id, send);
  expect((await keys.getPgpKey(k.id, view)).personas).toEqual([]);
  expect(await links.listLinks({ persona_id: candidate.id }, view)).toEqual([]);
  expect(
    (await admin.client.from("messages").select("id").eq("id", signed.id)).data,
  ).toEqual([]);
  await keys.deletePgpKey(k.id, send);
}, 120000);
it("rejects member inserts on each dataset table and cross-user watchlist writes", async () => {
  const db = member.client;
  const actor = await actors.createActor(
    { name: prefix + "-rls" },
    admin.fetch,
  );
  const p = await personas.createPersona(
    { platform: prefix, handle: "rls-a" },
    admin.fetch,
  );
  const q = await personas.createPersona(
    { platform: prefix, handle: "rls-b" },
    admin.fetch,
  );
  const k = await keys.createPgpKey(
    {
      fingerprint: crypto.randomUUID().replaceAll("-", "") + "12345678",
      armored_key: prefix,
    },
    admin.fetch,
  );
  const results = await Promise.all([
    db.from("threat_actors").insert({ name: prefix + "-denied", aliases: [] }),
    db
      .from("personas")
      .insert({ id: crypto.randomUUID(), platform: prefix, handle: "denied" }),
    db
      .from("pgp_keys")
      .insert({ fingerprint: "F".repeat(64), armored_key: prefix }),
    db.from("persona_pgp_keys").insert({
      persona_id: p.id,
      pgp_key_id: k.id,
      proof: "posted_on_profile",
    }),
    db.from("persona_links").insert({
      source_persona_id: p.id,
      target_persona_id: q.id,
      link_type: "other",
      rationale: "test",
    }),
    db.from("messages").insert({
      persona_id: p.id,
      posted_at: new Date().toISOString(),
      signing_key_id: null,
    }),
    db.from("watchlist").insert({ user_id: admin.id, actor_id: actor.id }),
  ]);
  for (const result of results) expect(result.error?.code).toBe("42501");
  await watch.upsertWatchlist(actor.id, { note: "original" }, admin.fetch);
  for (const mutation of [
    db.from("watchlist").update({ note: "changed" }),
    db.from("watchlist").delete(),
  ])
    expect(
      readRows(
        await mutation
          .eq("user_id", admin.id)
          .eq("actor_id", actor.id)
          .select(),
      ),
    ).toEqual([]);
  expect(await watch.listWatchlist({}, admin.fetch)).toMatchObject([
    { note: "original" },
  ]);
});
function readRows<T>(result: { data: T; error: unknown }) {
  expect(result.error).toBeNull();
  return result.data;
}
it("returns JSON errors for missing records, malformed identifiers and invalid pagination", async () => {
  for (const [path, methods] of Object.entries(paths)) {
    if (!path.includes(missing) || path.startsWith("watchlist")) continue;
    for (const method of methods.filter((m) => m === "GET" || m === "DELETE")) {
      const response = await admin.fetch("/api/" + path, { method });
      expect(response.status, path).toBe(404);
      expect(await response.json()).toMatchObject({
        error: { code: "not_found" },
      });
    }
  }
  for (const path of [
    "actors/not-a-uuid",
    "actors?limit=0",
    "personas?offset=-1",
    "links?persona_id=bad",
    "pgp-keys?limit=NaN",
    "watchlist?offset=no",
    "search?q=xx&limit=0",
  ])
    expect((await member.fetch("/api/" + path)).status, path).toBe(400);
});

it("pages private watchlist activity with one database request", async () => {
  const { data: actors, error } = await admin.client
    .from("threat_actors")
    .insert(Array.from({length: 12}, (_, i) => ({name: prefix + "-watch-" + i, aliases: []})))
    .select("id,name")
    .order("name")
    .order("id")
    .limit(12);
  expect(error).toBeNull();
  expect(actors).toHaveLength(12);
  const otherPage = await watchlistPage(admin.client, admin.id, "activity", 0);
  const added = await member.client
    .from("watchlist")
    .insert(actors!.map(({ id }) => ({ user_id: member.id, actor_id: id })));
  expect(added.error).toBeNull();
  try {
    const { vi } = await import("vitest");
    const rpc = vi.spyOn(member.client, "rpc");
    const from = vi.spyOn(member.client, "from");
    try {
      const result = await watchlistPage(member.client, member.id, "name", 10);
      expect(result.total).toBe(12);
      expect(result.entries.map((row) => row.actor.id)).toEqual(
        actors!.slice(10).map((row) => row.id),
      );
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(from).not.toHaveBeenCalled();
      expect(
        await watchlistPage(admin.client, admin.id, "activity", 0),
      ).toEqual(otherPage);
    } finally {
      rpc.mockRestore();
      from.mockRestore();
    }
  } finally {
    await member.client
      .from("watchlist")
      .delete()
      .eq("user_id", member.id)
      .in(
        "actor_id",
        actors!.map((a) => a.id),
      );
  }
});

it("guards stale edits and preserves evidence identity on correction", async () => {
  const actor = await actors.createActor(
    { name: prefix + "concurrency" },
    admin.fetch,
  );
  const lookup = await admin.fetch("/api/import/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify([{ kind: "actor", name: actor.name }, { kind: "actor", name: "x".repeat(1200) }]),
  });
  expect(lookup.status).toBe(200);
  expect(await lookup.json()).toEqual([[JSON.stringify(["actor", actor.name]), actor.id]]);
  const rename = {
    summary: "corrected",
    expected_updated_at: actor.updated_at,
  };
  await actors.updateActor(actor.id, rename, admin.fetch);
  await expect(
    actors.updateActor(actor.id, rename, admin.fetch),
  ).rejects.toMatchObject({ status: 409, code: "stale_write" });
  await expect(
    watch.upsertWatchlist(
      actor.id,
      { note: "late", only_if_exists: true },
      member.fetch,
    ),
  ).rejects.toMatchObject({ status: 404 });
  const p = await personas.createPersona(
    { platform: prefix, handle: "correct" },
    admin.fetch,
  );
  const key = await keys.createPgpKey(
    {
      fingerprint: crypto.randomUUID().replaceAll("-", "") + "abcd1234",
      armored_key: prefix,
    },
    admin.fetch,
  );
  try {
    expect(
      await keys.updatePgpKey(key.id, { armored_key: "material" }, admin.fetch),
    ).toMatchObject({ id: key.id, fingerprint: key.fingerprint });
    await expect(keys.updatePgpKey(key.id, {armored_key: "stale", expected_armored_key: prefix}, admin.fetch))
      .rejects.toMatchObject({status: 409, code: "stale_write"});
    await expect(personas.updatePersona(p.id, {notes: "stale", expected: {notes: "previous"}}, admin.fetch))
      .rejects.toMatchObject({status: 409, code: "stale_write"});
    const message = await messages.createMessage(
      p.id,
      {
        posted_at: new Date().toISOString(),
        metadata: { evidence: "retained" },
        signing_key_id: key.id,
      },
      admin.fetch,
    );
    expect(
      await messages.updateMessage(
        message.id,
        { excerpt: "correction" },
        admin.fetch,
      ),
    ).toMatchObject({
      id: message.id,
      signing_key_id: key.id,
      metadata: { evidence: "retained" },
    });
    const path = "/api/messages/" + message.id;
    expect(
      (
        await admin.fetch(path, {
          method: "PATCH",
          body: '{"excerpt":"ignored"}',
        })
      ).status,
    ).toBe(415);
    const duplicate = await admin.fetch(path, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: '{"metadata":{"source":1,"source":2}}',
    });
    expect(duplicate.status).toBe(400);
    expect(await duplicate.json()).toMatchObject({
      error: { field: "metadata" },
    });
    const body = JSON.stringify({
      posted_at: message.posted_at,
      excerpt: "import",
      import_deduplicate: true,
    });
    const writes = await Promise.all(
      [1, 2].map(() =>
        admin.fetch("/api/personas/" + p.id + "/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        }),
      ),
    );
    expect(writes.map((r) => r.status).sort()).toEqual([201, 409]);
    const sameMillisecond = JSON.parse(body);
    sameMillisecond.posted_at = new Date(message.posted_at).toISOString().replace("Z", "321Z");
    expect((await admin.fetch("/api/personas/" + p.id + "/messages", {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(sameMillisecond),
    })).status).toBe(201);
    const imported = await writes.find(r => r.status === 201)!.json();
    const update = (excerpt: string) => admin.fetch("/api/messages/" + imported.id, {
      method: "PATCH", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({excerpt, expected: {excerpt: "import"}}),
    });
    expect((await update("corrected")).status).toBe(200);
    expect((await update("stale")).status).toBe(409);
    expect((await admin.fetch("/api/personas/" + p.id + "/messages", {
      method: "POST", headers: {"Content-Type": "application/json"}, body,
    })).status).toBe(201);
  } finally {
    await keys.deletePgpKey(key.id, admin.fetch);
  }
});

it("imports raw fractional timestamps and recognizes the equivalent API representation", async () => {
  const persona = await personas.createPersona({ platform: prefix, handle: "precision" }, admin.fetch);
  const path = "/api/personas/" + persona.id + "/messages";
  // Exercise an obsolete client against the deployed PostgREST schema.
  const retired = await admin.client.rpc("import_message" as never, {
    persona: persona.id, evidence: { posted_at: "2026-03-01T10:00:00Z", excerpt: 42 },
  } as never);
  expect(retired.error?.code).toBe("PGRST202");
  for (const [raw, canonical] of [
    ["2026-03-01T10:00:00.1239999Z", "2026-03-01T10:00:00.123999Z"],
    ["2026-03-01T15:30:00.1230000+05:30", "2026-03-01T10:00:00.123000Z"],
    ["2026-03-01T01:00:00.999999-09:00", "2026-03-01T10:00:00.999999Z"],
    ["2026-03-01T10:00:00.001Z", "2026-03-01T10:00:00.001000Z"],
    ["2026-03-01T10:00:00Z", "2026-03-01T10:00:00.000000Z"],
  ]) {
    const imported = await admin.fetch(path, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ posted_at: raw, import_deduplicate: true }) });
    expect(imported.status).toBe(201);
    expect(postingInstant.parse((await imported.json()).posted_at)).toBe(canonical);
    const replay = await admin.fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ posted_at: canonical, import_deduplicate: true }),
    });
    expect(replay.status).toBe(409);
  }
  expect(await messages.listMessages(persona.id, {}, admin.fetch)).toHaveLength(5);
});
