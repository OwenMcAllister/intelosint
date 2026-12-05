import { expectClearRoutes } from "./map-geometry";
import { test, expect } from "@playwright/test";
import { signInFixture } from "./auth-helpers";
import type { Actor } from "@/app/types/api";

test("dashboard, filtered directory and persona evidence", async ({ page }) => {
  await signInFixture(page, "member");
  await expect(
    page.getByRole("heading", { name: "Latest messages" }),
  ).toBeVisible();
  await page.getByRole("link", { name: /Browse actors/ }).click();
  await page
    .getByRole("textbox", { name: "Search actors" })
    .fill("Fixture Group");
  await expect(page).toHaveURL(/q=Fixture/);
  await page.getByLabel("Motivation", { exact: true }).selectOption("other");
  await expect(
    page.getByText("1 matching actor", { exact: true }),
  ).toBeVisible();
  const fixtures: Actor[] = await (
    await page.request.get("/api/actors?q=Fixture%20Group")
  ).json();
  const rich = fixtures.find((a) => a.persona_count === 16)!;
  await page.goto("/actors/" + rich.id);
  await page
    .getByRole("button", { name: /^Inspect fixture-user-1 · / })
    .press("Enter");
  await expect(page.getByRole("link", { name: /Open persona/ })).toBeVisible();
  await page.getByRole("button", { name: "View as table" }).click();
  await page
    .getByRole("button", { name: /fixture-user-17/ })
    .filter({ hasText: "↔" })
    .first()
    .click();
  await expect(
    page.getByRole("complementary", { name: "Selected record" }),
  ).toContainText("Synthetic fixture evidence");
  await page.goto("/actors/not-a-uuid");
  await expect(
    page.getByRole("heading", { name: "Actor unavailable" }),
  ).toBeVisible();
});

test("directory pagination, empty results and sparse records", async ({
  page,
}) => {
  await signInFixture(page, "member");
  await page.goto("/actors?q=Fixture&limit=1");
  const first = await page
    .getByRole("table")
    .getByRole("link")
    .first()
    .innerText();
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await expect(
    page.getByRole("table").getByRole("link").first(),
  ).not.toHaveText(first);
  await page.goBack();
  await expect(page.getByRole("table").getByRole("link").first()).toHaveText(
    first,
  );
  const search = page.getByRole("textbox", { name: "Search actors" });
  await search.fill("fixture-no-such-name");
  await expect(
    page.getByRole("heading", { name: "No actors on this page" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(search).toHaveValue("");
  const records: Actor[] = await (
    await page.request.get("/api/actors?q=Fixture")
  ).json();
  await page.goto("/actors/" + records.find((a) => !a.persona_count)!.id);
  await expect(
    page.getByRole("heading", { name: "No personas recorded" }),
  ).toBeVisible();
  await expect(page.getByRole("button", {name: /View as (map|table)/})).toHaveCount(0);
  await page.goto("/actors/00000000-0000-0000-0000-000000000000");
  await expect(
    page.getByRole("heading", { name: "Actor unavailable" }),
  ).toBeVisible();
});

test("map fits a large actor and preserves navigation at higher zoom", async ({
  page,
}) => {
  await signInFixture(page, "admin");
  const name = "U1 map " + crypto.randomUUID();
  const created = await page.request.post("/api/actors", {
    data: { name, motivation: "other" },
  });
  expect(created.status()).toBe(201);
  const actor: Actor = await created.json();
  const ids: string[] = [];
  try {
    for (let index = 1; index <= 31; index++) {
      const response = await page.request.post("/api/personas", {
        data: {
          actor_id: actor.id,
          platform: "Fixture Forum",
          handle: "Account " + index + " · " + name,
        },
      });
      expect(response.status()).toBe(201);
      ids.push((await response.json()).id);
    }
    await page.goto("/actors/" + actor.id);
    const map = page.getByRole("region", { name: "Persona map" });
    await expect(map.getByRole("button", { name: /^Inspect / })).toHaveCount(
      31,
    );
    await map.getByRole("button", { name: "Zoom in", exact: true }).click();
    await map.getByRole("button", { name: "Fit map", exact: true }).click();
    await map.getByRole("button", { name: "View as table" }).click();
    await map
      .getByRole("button", { name: "Account 31 · " + name, exact: true })
      .click();
    await expect(
      map.getByRole("link", { name: /Open persona/ }),
    ).toHaveAttribute("href", "/personas/" + ids[30]);
    for (let i = 1; i < ids.length; i++) {
      const response = await page.request.post("/api/links", {
        data: {
          persona_a_id: ids[i - 1],
          persona_b_id: ids[i],
          link_type: "profile_cross_link",
          rationale: "Synthetic geometry fixture",
        },
      });
      expect(response.status()).toBe(201);
    }
    await page.reload();
    await expectClearRoutes(map);
  } finally {
    for (const id of ids) await page.request.delete("/api/personas/" + id);
    await page.request.delete("/api/actors/" + actor.id);
  }
});

for (const query of ["Belarusian Cyber Partisans", "Fixture Group"]) {
  test(query + " map connections attach only to their named endpoints", async ({ page }) => {
    await signInFixture(page, "member");
    const actors: Actor[] = await (
      await page.request.get("/api/actors?q=" + encodeURIComponent(query))
    ).json();
    const actor = actors.find(a => a.name === query || a.persona_count === 16);
    test.skip(!actor && query === "Belarusian Cyber Partisans", "Requires the optional real dataset");
    expect(actor).toBeDefined();
    await page.goto("/actors/" + actor!.id);
    await expectClearRoutes(page.getByRole("region", { name: "Persona map" }));
  });
}
