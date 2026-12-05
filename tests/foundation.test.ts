import sharp from "sharp";
import { testOrigin } from "./ports";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestUser } from "./users";
import { safeNext } from "../app/lib/auth/next";
import { parsePagination } from "../app/lib/api/pagination";

let a: Awaited<ReturnType<typeof createTestUser>>;
let b: typeof a;
beforeAll(async () => {
  a = await createTestUser();
  b = await createTestUser(true);
});
afterAll(async () => {
  await Promise.all([a?.cleanup(), b?.cleanup()]);
});
it("retains relative destinations and rejects remote destinations", () => {
  for (const bad of [
    "https://bad.test",
    "//bad.test",
    "/\\bad.test",
    "/a/..//bad.test",
    "/login",
  ])
    expect(safeNext(bad)).toBe("/");
  expect(safeNext("/search?q=foo")).toBe("/search?q=foo");
  expect(parsePagination(new URLSearchParams("limit=200"))).toEqual({
    limit: 100,
    offset: 0,
  });
  expect(() => parsePagination(new URLSearchParams("offset=-1"))).toThrow();
});
it("redirects page requests and returns JSON for anonymous API requests", async () => {
  const origin = testOrigin;
  const page = await fetch(origin + "/actors?q=test", { redirect: "manual" });
  expect(
    new URL(page.headers.get("location")!, origin).searchParams.get("next"),
  ).toBe("/actors?q=test");
  const api = await fetch(origin + "/api/me");
  expect(api.status).toBe(401);
  expect(await api.json()).toMatchObject({ error: { code: "unauthorized" } });
  for (const path of ["/login", "/signup"])
    expect(
      new URL((await a.fetch(path)).headers.get("location")!, origin).pathname,
    ).toBe("/");
});
it("creates profiles through signup, validates edits and reports username conflicts", async () => {
  expect(await (await a.fetch("/api/me")).json()).toMatchObject({
    id: a.id,
    username: a.username,
    is_admin: false,
    avatar_url: null,
  });
  const patch = (username: string) =>
    a.fetch("/api/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username }),
    });
  expect((await patch("  ")).status).toBe(400);
  expect((await patch(b.username)).status).toBe(409);
  expect(await (await patch(a.username + "-edited")).json()).toMatchObject({
    username: a.username + "-edited",
  });
});
it("validates, replaces and removes avatar objects", async () => {
  const upload = (blob: Blob) => {
    const form = new FormData();
    form.set("file", blob, "image");
    return a.fetch("/api/me/avatar", { method: "PUT", body: form });
  };
  expect((await upload(new Blob(["text"], { type: "image/png" }))).status).toBe(
    400,
  );
  expect(
    (await upload(new Blob([new Uint8Array(4194305)], { type: "image/png" })))
      .status,
  ).toBe(400);
  // A stopped request uploaded the file but never committed its profile path.
  const interrupted = await a.client.storage
    .from("profile-avatars")
    .upload(a.id + "/interrupted.png", Uint8Array.of(1), {
      contentType: "image/png",
    });
  expect(interrupted.error).toBeNull();
  for (const byte of [1, 2]) {
    const response = await upload(
      new Blob(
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
        {
          type: "image/png",
        },
      ),
    );
    expect(response.status).toBe(200);
    expect(
      (
        await upload(
          new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)], {
            type: "image/png",
          }),
        )
      ).status,
    ).toBe(400);
    expect((await fetch((await response.json()).avatar_url)).status).toBe(200);
    expect(
      (await a.client.storage.from("profile-avatars").list(a.id)).data,
    ).toHaveLength(1);
  }
  expect((await a.fetch("/api/me/avatar", { method: "DELETE" })).status).toBe(
    204,
  );
  expect(
    (await a.client.storage.from("profile-avatars").list(a.id)).data,
  ).toHaveLength(0);
});
it("enforces ownership and column grants independently of the app", async () => {
  expect(
    (await a.client.from("profiles").select().eq("id", b.id)).data,
  ).toEqual([]);
  expect(
    (
      await a.client
        .from("profiles")
        .update({ username: "foreign" })
        .eq("id", b.id)
        .select()
    ).data,
  ).toEqual([]);
  expect(
    (await a.client.from("profiles").update({ is_admin: true }).eq("id", a.id))
      .error,
  ).toBeTruthy();
  expect(
    (
      await a.client
        .from("threat_actors")
        .insert({ name: a.username, aliases: [] })
    ).error,
  ).toBeTruthy();
  const bucket = a.client.storage.from("profile-avatars");
  expect(
    (
      await bucket.upload(
        b.id + "/foreign.png",
        new Blob(["x"], { type: "image/png" }),
      )
    ).error,
  ).toBeTruthy();
  const owned = b.client.storage.from("profile-avatars");
  const object = b.id + "/owned.png";
  expect(
    (await owned.upload(object, new Blob(["fixture"], { type: "image/png" })))
      .error,
  ).toBeNull();
  expect((await bucket.list(b.id)).data).toEqual([]);
  expect((await bucket.download(object)).error).toBeTruthy();
  await bucket.remove([object]);
  expect((await owned.download(object)).error).toBeNull();
});

it("enforces username length and printable characters on direct writes", async () => {
  for (const username of ["x".repeat(81), "broken\nname", " padded "]) {
    const { error } = await a.client
      .from("profiles")
      .update({ username })
      .eq("id", a.id);
    expect(error?.code).toBe("23514");
  }
});

it("falls back to bounded unique usernames for invalid signup metadata", async () => {
  const { localAuthAdmin } = await import("./users");
  const manager = localAuthAdmin();
  const ids: string[] = [];
  const base = crypto.randomUUID().padEnd(80, "x");
  try {
    for (const suffix of ["", "1"]) {
      const result = await manager.auth.admin.createUser({
        email: crypto.randomUUID() + "@example.test",
        email_confirm: true,
        user_metadata: {
          username: base + "\nextra",
          require_exact_username: true,
        },
      });
      expect(result.error).toBeNull();
      const id = result.data.user!.id;
      ids.push(id);
      const profile = await manager
        .from("profiles")
        .select("username")
        .eq("id", id)
        .single();
      expect(profile.data?.username).toBe(
        base.slice(0, 80 - suffix.length) + suffix,
      );
    }
  } finally {
    await Promise.all(ids.map((id) => manager.auth.admin.deleteUser(id)));
  }
});

it("restricts fixture provisioning to loopback addresses", async () => {
  const { localFixtureUrl } = await import("../scripts/fixture-url.mjs");
  expect(localFixtureUrl("http://127.0.0.1:54321")).toBe(
    "http://127.0.0.1:54321/",
  );
  expect(localFixtureUrl("http://[::1]:54321")).toBe("http://[::1]:54321/");
  for (const host of [
    "https://supabase.example",
    "https://127.0.0.1.example",
    "https://127.0.0.1@example.com",
  ])
    expect(() => localFixtureUrl(host)).toThrow("Expected local Supabase");
});

it("identifies missing or invalid public configuration at registration", async () => {
  const { register } = await import("../instrumentation");
  const { vi } = await import("vitest");
  try {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "not-a-url");
    expect(register).toThrow("NEXT_PUBLIC_SUPABASE_URL");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect(register).toThrow("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  } finally {
    vi.unstubAllEnvs();
  }
});
