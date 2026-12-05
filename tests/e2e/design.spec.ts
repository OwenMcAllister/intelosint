import { expect, test } from "@playwright/test";
import { signInFixture } from "./auth-helpers";

test("phone map keeps readable labels, sparse cards and qualified evidence", async ({
  page,
}) => {
  await signInFixture(page, "member");
  await page.setViewportSize({ width: 390, height: 844 });
  const actors: { id: string; persona_count: number }[] = await (
    await page.request.get("/api/actors?q=Fixture")
  ).json();
  await page.goto("/actors/" + actors.find((a) => a.persona_count === 16)!.id);
  const region = page.getByRole("region", { name: "Persona map" });
  await region.getByRole("button", { name: "View as map" }).click();
  await region.getByRole("button", { name: "Fit map" }).click();
  const labels = await region
    .locator("svg[aria-label] g[role=button] text")
    .evaluateAll((items) =>
      items.map((el) => el.getBoundingClientRect().height),
    );
  expect(labels.length).toBeGreaterThan(0);
  expect(Math.min(...labels)).toBeGreaterThanOrEqual(12);
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    const ratios = await region.evaluate((map) => {
      const canvas = document.createElement("canvas").getContext("2d")!;
      const styles = getComputedStyle(map.querySelector(".paper-grid")!);
      const luminance = () =>
        Array.from(canvas.getImageData(0, 0, 1, 1).data)
          .slice(0, 3)
          .map((v) => {
            const s = v / 255;
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          })
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const paint = (color: string) => {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
      };
      paint(getComputedStyle(document.body).backgroundColor);
      paint(styles.backgroundColor);
      canvas.globalAlpha = 0.05;
      paint(styles.color);
      canvas.globalAlpha = 0.05;
      paint(styles.color);
      canvas.globalAlpha = 1;
      const background = luminance();
      const backdrop = canvas.getImageData(0, 0, 1, 1);
      return Array.from(
        map.querySelectorAll(
          "g[role=button] > path[stroke=transparent] + path, path[data-spoke]",
        ),
      ).map((path) => {
        canvas.putImageData(backdrop, 0, 0);
        canvas.globalAlpha = Number(getComputedStyle(path).opacity);
        paint(getComputedStyle(path).stroke);
        const stroke = luminance();
        return (
          (Math.max(stroke, background) + 0.05) /
          (Math.min(stroke, background) + 0.05)
        );
      });
    });
    expect(ratios.length).toBeGreaterThan(0);
    expect(Math.min(...ratios)).toBeGreaterThanOrEqual(3);
  }
  await page.goto("/personas?q=never-match-ui-fixture");
  await expect(page.getByText("0 matching personas")).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Pagination" }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page.getByRole("textbox", { name: "Handle" })).toBeEmpty();
  for (const path of [
    "/nothing-here",
    "/personas/not-a-uuid",
    "/pgp-keys/not-a-uuid",
    "/actors/not-a-uuid",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "unavailable",
    );
  }
});

test("bundled parallel links retain each supporting record", async ({
  page,
}) => {
  await signInFixture(page, "member");
  // These historical same-type records predate the uniqueness check on new links.
  const path = "/actors/00971cb8-26fd-5b67-ae28-87c79e03ffe1";
  const response = await page.request.get("/api" + path + "/graph");
  test.skip(response.status() === 404, "Requires the real-data snapshot");
  expect(response.ok()).toBe(true);
  const graph: import("@/app/types/api").Graph = await response.json();
  const endpoints = [
    "29ca60aa-3af7-5909-afe2-05011efabca2",
    "c1ac73fb-be15-566c-9152-4a7f202e08a0",
  ];
  const expected = graph.edges.filter(
    (e) =>
      e.link_type === "profile_cross_link" &&
      endpoints.includes(e.source) &&
      endpoints.includes(e.target),
  );
  expect(expected).toHaveLength(2);
  await page.goto(path);
  const map = page.getByRole("region", { name: "Persona map" });
  await map.getByRole("button", { name: "View as table" }).click();
  let rows = map.getByRole("row").filter({ hasText: "evidence links" });
  for (const id of endpoints) {
    const node = graph.nodes.find((n) => n.id === id)!;
    rows = rows.filter({ hasText: node.label.replace(/^[a-z]+:/i, "") });
  }
  await expect(rows).toHaveCount(1);
  await rows.getByRole("button").click();
  const inspector = map.getByRole("complementary", { name: "Selected record" });
  for (const record of expected) {
    await expect(inspector).toContainText(record.rationale!);
    await expect(
      inspector.locator('a[href="' + record.evidence_url + '"]'),
    ).toBeVisible();
  }
});

test("sparse records keep citations, compact maps and a cue for overflowing columns", async ({
  page,
}) => {
  await signInFixture(page, "member");
  const path = "/actors/edbe687f-3cd4-5a1c-a1ed-36f13e9e1fc2";
  const record = await page.request.get("/api" + path);
  test.skip(
    record.status() === 404,
    "Requires APT39 in the real-data snapshot",
  );
  expect(record.ok()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  const plot = page.locator("svg[aria-label='Persona relationship diagram']");
  await expect(plot).toBeVisible();
  expect((await plot.boundingBox())!.height).toBeLessThan(110);
  await expect(
    page.locator("main .whitespace-pre-wrap a").first(),
  ).toHaveAttribute("href", /^https?:/);
  const tables = page.locator("[data-slot=table-container]");
  for (const table of await tables.all()) {
    if (await table.evaluate((el) => el.scrollWidth > el.clientWidth + 1)) {
      await expect(
        table.locator("..").getByText("Scroll horizontally", { exact: false }),
      ).toBeVisible();
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/personas");
  await expect(
    page.getByText("Handle / platform", { exact: true }),
  ).toBeVisible();
  const first = page.getByRole("article").first();
  await expect(first.getByRole("link").first()).toHaveAttribute(
    "href",
    /^\/personas\//,
  );
  await expect(first.getByText("First seen", { exact: true })).toBeHidden();
});
