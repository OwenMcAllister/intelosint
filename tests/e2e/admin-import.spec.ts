import { test, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import example from "../../public/import-example.json";
import { signInFixture } from "./auth-helpers";

test("bulk import resolves records, finds an actor and skips a repeat", async ({
  page,
}) => {
  await signInFixture(page, "admin");
  const nonce = randomBytes(20).toString("hex").toUpperCase();
  const actor = "Synthetic Lantern " + nonce;
  const content = JSON.stringify(example)
    .replaceAll("Synthetic Lantern Lab", actor)
    .replaceAll("Example Board", "Synthetic " + nonce)
    .replaceAll(example.pgp_keys[0].fingerprint, nonce);
  const file = {
    name: "example.json",
    mimeType: "application/json",
    buffer: Buffer.from(content),
  };
  const cleanup: Promise<string>[] = [];
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (
      response.status() === 201 &&
      response.request().method() === "POST" &&
      ["/api/personas", "/api/actors", "/api/pgp-keys"].includes(path)
    )
      cleanup.push(response.json().then((data) => path + "/" + data.id));
  });
  try {
    await page.goto("/admin/import");
    await expect(page.getByLabel("Choose or drop")).toBeEnabled();
    for (const status of ["7 created", "7 skipped-duplicate"]) {
      await page.getByLabel("Choose or drop").setInputFiles(file);
      await page.getByRole("button", { name: "Run import" }).click();
      await expect(
        page.getByRole("heading", { name: "Import results" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Dry-run preview" }),
      ).toHaveCount(0);
      await expect(page.getByText("7 / 7 processed")).toContainText(status);
    }
    await page.goto("/search?q=" + encodeURIComponent(actor));
    await expect(
      page.locator("main a").filter({ hasText: actor }),
    ).toBeVisible();
  } finally {
    for (const path of (await Promise.all(cleanup)).reverse())
      expect((await page.request.delete(path)).ok()).toBe(true);
  }
});
test("invalid row prevents sending any file rows", async ({ page }) => {
  await signInFixture(page, "admin");
  await page.goto("/admin/import");
  await expect(page.getByLabel("Choose or drop")).toBeEnabled();
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/api/"))
      writes.push(r.url());
  });
  await page.getByLabel("Choose or drop").setInputFiles({
    name: "invalid.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      '{"actors":[{"name":"Unsent synthetic row"},{"name":""}]}',
    ),
  });
  await expect(
    page.getByRole("alert").filter({ hasText: "actors row 2 name" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Run import" })).toHaveCount(0);
  expect(writes).toEqual([]);
});
test("members see the access boundary on both admin routes", async ({
  page,
}) => {
  await signInFixture(page, "member");
  for (const path of ["/admin", "/admin/import"]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: /403 · Administrator/ }),
    ).toBeVisible();
    await expect(
      page.locator('a[href="/admin"], a[href="/admin/import"]'),
    ).toHaveCount(0);
  }
});

test("failed execution lookup accounts for every row and offers retry", async ({page}) => {
  await signInFixture(page, "admin");
  await page.goto("/admin/import");
  const file = page.getByLabel("Choose or drop");
  await expect(file).toBeEnabled();
  const messages = [1, 2].map(n => ({
    persona: {platform: "Fixture Forum", handle: "fixture-user-1"},
    posted_at: "2026-01-02T03:04:00Z", excerpt: "lookup failure " + n,
  }));
  await file.setInputFiles({name: "messages.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({messages}))});
  const run = page.getByRole("button", {name: "Run import"});
  await expect(run).toBeEnabled();
  await page.route("**/api/import/lookup", route => route.fulfill({
    status: 503, json: {error: {message: "Temporary lookup failure"}},
  }));
  await run.click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Temporary lookup failure");
  await expect(page.getByRole("row").filter({hasText: "not-attempted"})).toHaveCount(2);
  await expect(page.getByRole("button", {name: "Retry import"})).toBeEnabled();
  await expect(page.getByRole("heading", {name: "Import results"})).toHaveCount(0);
});
