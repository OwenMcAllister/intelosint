import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInFixture } from "./auth-helpers";

test("reopening during refresh uses the saved actor and preserves a newer edit", async ({
  page,
}) => {
  await signInFixture(page, "admin");
  const actor = await (
    await page.request.post("/api/actors", {
      data: { name: "Edit " + randomUUID(), summary: "Original" },
    })
  ).json();
  const api = "/api/actors/" + actor.id;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await page.goto("/actors/" + actor.id);
    const open = page.getByRole("button", { name: "Edit actor", exact: true });
    const dialog = page.getByRole("dialog");
    await open.click();
    await dialog.getByLabel("Summary").fill("First save");
    await page.route("**/actors/" + actor.id + "*", async (route) => {
      if (route.request().headers().rsc === "1") await gate;
      await route.continue();
    });
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await open.click();
    await expect(dialog.getByLabel("Summary")).toHaveValue("First save");
    const previousRefresh = page.waitForResponse(
      (r) => r.url().includes("/actors/" + actor.id) && r.request().headers().rsc === "1",
    );
    release();
    await (await previousRefresh).finished();
    expect(
      (
        await page.request.patch(api, {
          data: { summary: "Changed elsewhere" },
        })
      ).ok(),
    ).toBe(true);
    await dialog.getByLabel("Summary").fill("My draft");
    const refreshed = page.waitForResponse(
      (r) => r.url().includes("/actors/" + actor.id) && r.request().headers().rsc === "1",
    );
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "changed after you opened",
    );
    await expect(dialog.getByLabel("Summary")).toHaveValue("My draft");
    await (await refreshed).finished();
    await dialog.getByRole("button", {name: "Review current values"}).click();
    await expect(dialog.getByRole("region", {name: "Current values"})).toContainText("Changed elsewhere");
    await expect(dialog.getByLabel("Summary")).toHaveValue("My draft");
    expect((await (await page.request.get(api)).json()).summary).toBe("Changed elsewhere");
    await dialog.getByLabel("Summary").fill("Reconciled draft");
    await dialog.getByRole("button", {name: "Save", exact: true}).click();
    await expect(dialog).toHaveCount(0);
    await open.click();
    await expect(dialog.getByLabel("Summary")).toHaveValue("Reconciled draft");
    expect((await (await page.request.get(api)).json()).summary).toBe("Reconciled draft");
  } finally {
    release();
    await page.request.delete(api);
  }
});

test("saving a card note after removal in another tab keeps it removed", async ({
  page,
  context,
}) => {
  await signInFixture(page, "admin");
  const name = "Watch " + randomUUID();
  const actor = await (
    await page.request.post("/api/actors", { data: { name } })
  ).json();
  const watch = "/api/watchlist/" + actor.id;
  try {
    expect(
      (await page.request.put(watch, { data: { note: "Saved" } })).ok(),
    ).toBe(true);
    await page.goto("/watchlist");
    const row = page.getByRole("article", { name, exact: true });
    await row.getByRole("button", { name: "Edit note", exact: true }).click();
    await row.getByLabel("Private note").fill("Late note");
    const tab = await context.newPage();
    await tab.goto("/actors/" + actor.id);
    await tab.getByRole("button", { name: "Watching", exact: true }).click();
    await tab.getByRole("menuitem", { name: "Remove", exact: true }).click();
    await expect(
      tab.getByRole("button", { name: "Watch", exact: true }),
    ).toBeEnabled();
    await row.getByRole("button", { name: "Save note" }).click();
    await expect(
      page.getByText("This actor was removed from your watchlist."),
    ).toBeVisible();
    await expect(row).toHaveCount(0);
    await tab.reload();
    await expect(tab.getByRole("button", { name: "Watch", exact: true })).toBeVisible();
  } finally {
    await page.request.delete("/api/actors/" + actor.id);
  }
});

test("the open Watching menu survives the post-add refresh", async ({
  page,
}) => {
  await signInFixture(page, "admin");
  const actor = await (
    await page.request.post("/api/actors", {
      data: { name: "Menu " + randomUUID() },
    })
  ).json();
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  try {
    await page.goto("/actors/" + actor.id);
    await page.route("**/actors/" + actor.id + "*", async (route) => {
      if (route.request().headers().rsc === "1") await gate;
      await route.continue();
    });
    const refreshed = page.waitForResponse(
      (r) =>
        r.url().includes("/actors/" + actor.id) &&
        r.request().headers().rsc === "1",
    );
    await page.getByRole("button", { name: "Watch", exact: true }).click();
    await page.getByRole("button", { name: "Watching", exact: true }).click();
    const item = page.getByRole("menuitem", { name: "Edit note" });
    await expect(item).toBeVisible();
    release();
    await (await refreshed).finished();
    await item.click();
    await expect(
      page.getByRole("dialog").getByLabel("Private note"),
    ).toBeVisible();
  } finally {
    release();
    await page.request.delete("/api/actors/" + actor.id);
  }
});

test.describe("Berlin evidence editor", () => {
  test.use({ timezoneId: "Europe/Berlin" });
  test("excerpt-only PATCH preserves the repeated-hour instant and concurrent citation", async ({page}) => {
    await signInFixture(page, "admin");
    const persona = await (await page.request.post("/api/personas", {
      data: {platform: "Synthetic evidence", handle: randomUUID()},
    })).json();
    const path = "/api/personas/" + persona.id;
    try {
      const feed = path + "/messages";
      const message = await (await page.request.post(feed, {
        data: {posted_at: "2026-10-25T01:30:45.123456Z", excerpt: "Before"},
      })).json();
      const endpoint = "/api/messages/" + message.id;
      await page.goto("/personas/" + persona.id);
      await page.getByRole("button", {name: "Message actions"}).click();
      await page.getByRole("button", {name: "Edit message"}).click();
      const url = "https://example.test/second-editor";
      expect((await page.request.patch(endpoint, {data: {url}})).ok()).toBe(true);
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Excerpt").fill("After");
      const response = page.waitForResponse(r => r.url().endsWith(endpoint) && r.request().method() === "PATCH");
      await dialog.getByRole("button", {name: "Save", exact: true}).click();
      const saved = await response;
      expect(saved.request().postDataJSON()).toEqual({excerpt: "After", expected: {excerpt: "Before"}});
      expect(saved.ok()).toBe(true);
      expect(await (await page.request.get(feed)).json()).toMatchObject([
        {id: message.id, posted_at: message.posted_at, excerpt: "After", url},
      ]);
    } finally { await page.request.delete(path); }
  });
});

test("an editor can correct a long note and rejects the outdated original", async ({ page }) => {
  await signInFixture(page, "admin");
  const notes = "Long case note. ".repeat(1200);
  const created = await page.request.post("/api/personas", {
    data: { platform: "Note test", handle: randomUUID(), notes },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const api = "/api/personas/" + id;
  try {
    await page.goto("/personas/" + id);
    await page.getByRole("button", { name: "Edit persona", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Notes")).toHaveValue(notes);
    await dialog.getByLabel("Notes").fill("Revised note");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const stale = await page.request.patch(api, { data: { notes: "Late", expected: { notes } } });
    expect(stale.status()).toBe(409);
    expect((await (await page.request.get(api)).json()).notes).toBe("Revised note");
  } finally {
    await page.request.delete(api);
  }
});
