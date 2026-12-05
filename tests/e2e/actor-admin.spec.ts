import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { signInFixture } from "./auth-helpers";

test("member actor directory, record and map have no editing controls", async ({
  page,
}) => {
  await signInFixture(page, "member");
  const records: { name: string; persona_count: number }[] = await (
    await page.request.get("/api/actors?q=Fixture%20Group")
  ).json();
  const actor = records.find((r) => r.persona_count === 16)!;
  await page.goto("/actors?q=" + encodeURIComponent(actor.name));
  await expect(
    page.getByRole("heading", { name: "Actors", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^(New|Edit|Delete) actor$/ }),
  ).toHaveCount(0);
  await page
    .getByRole("link", { name: actor.name, exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const map = page.getByRole("region", { name: "Persona map" });
  await map
    .getByRole("button", { name: /^Inspect / })
    .first()
    .press("Enter");
  await expect(
    map.getByRole("complementary", { name: "Selected record" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: /^(New persona|Create link|Add link from this persona|Edit (actor|persona|link)|Delete (actor|persona|link))$/,
    }),
  ).toHaveCount(0);
});

const evidence = process.env.A1_EVIDENCE;
const views = evidence
  ? [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]
  : [{ width: 390, height: 844 }];
for (const viewport of views)
  for (const theme of evidence ? ["light", "dark"] : ["light"]) {
    test(
      "curate an actor and its map at " + viewport.width + " in " + theme,
      async ({ page }) => {
        test.setTimeout(90000);
        page.setDefaultTimeout(10000);
        await page.setViewportSize(viewport);
        await signInFixture(page, "admin");
        await page.evaluate((t) => localStorage.setItem("theme", t), theme);
        const name = "A1 " + randomUUID(),
          handles = [
            "North " + randomUUID().slice(0, 8),
            "South " + randomUUID().slice(0, 8),
          ];
        const dialog = page.getByRole("dialog"),
          map = page.getByRole("region", { name: "Persona map" }),
          panel = map.getByRole("complementary", { name: "Selected record" });
        const click = async (label: string) => {
          if (
            /^(Edit|Delete) persona$/.test(label) &&
            !(await page
              .getByRole("button", { name: label, exact: true })
              .first()
              .isVisible())
          )
            await page
              .getByRole("button", { name: /^Persona actions/ })
              .first()
              .click();
          await page
            .getByRole("button", { name: label, exact: true })
            .filter({ visible: true })
            .first()
            .click();
        };
        const shot = async (label: string) => {
          if (!evidence) return;
          if (label.endsWith("-panel")) {
            const anchor =
              viewport.width < 640
                ? panel
                : page.getByRole("heading", { name, exact: true });
            await anchor.evaluate(
              (el, phone) =>
                el.scrollIntoView({
                  block: phone ? "end" : "start",
                  behavior: "instant",
                }),
              viewport.width < 640,
            );
          }
          await page.mouse.move(1, 1);
          await expect(
            page.locator("[data-sonner-toast][data-visible=true]"),
          ).toHaveCount(0, { timeout: 10000 });
          await mkdir(evidence, { recursive: true });
          await page.screenshot({
            path:
              evidence +
              "/actor-flow-" +
              label +
              "-" +
              viewport.width +
              "-" +
              theme +
              ".png",
            animations: "disabled",
          });
        };
        const save = async (label = "Save") => {
          await dialog
            .getByRole("button", { name: label, exact: true })
            .click();
          await expect(dialog).toHaveCount(0);
        };
        const records: { path: string; id: string }[] = [];
        const create = async (path: string) => {
          const response = page.waitForResponse(
            (r) =>
              new URL(r.url()).pathname === path &&
              r.request().method() === "POST" &&
              r.status() === 201,
          );
          await save();
          const { id } = await (await response).json();
          records.push({ path, id });
          return id as string;
        };
        try {
          await page.goto("/actors");
          await expect(
            page.getByRole("button", { name: "New actor", exact: true }),
          ).toBeVisible();
          await shot("directory");
          await click("New actor");
          await dialog.getByLabel("Name", { exact: true }).fill(name);
          await shot("create");
          const actor = await create("/api/actors");
          await page.goto("/actors?q=" + encodeURIComponent(name));
          await page
            .getByRole("link", { name, exact: true })
            .filter({ visible: true })
            .click();
          await expect(page).toHaveURL(new RegExp("/actors/" + actor + "$"));
          await expect(
            page.getByRole("heading", { name, exact: true }),
          ).toBeVisible();
          await click("Edit actor");
          await dialog.getByLabel("Summary").fill("Temporary research record");
          await shot("edit");
          await save();
          await expect(
            page.getByText("Temporary research record", { exact: true }),
          ).toBeVisible();
          const ids: string[] = [];
          let firstPosition = "";
          for (const handle of handles) {
            await click("New persona");
            await expect(
              dialog.getByLabel("Attributed actor", { exact: true }),
            ).toHaveValue(actor);
            await dialog
              .getByLabel("Platform", { exact: true })
              .fill("Research");
            await dialog.getByLabel("Handle", { exact: true }).fill(handle);
            if (!ids.length) await shot("new-persona");
            ids.push(await create("/api/personas"));
            const first = map.getByRole("button", {
              name: "Inspect " + handles[0] + " · Research",
              exact: true,
            });
            await expect(first).toBeVisible();
            if (ids.length === 1)
              firstPosition = (await first.getAttribute("transform"))!;
          }
          const first = map.getByRole("button", {
            name: "Inspect " + handles[0] + " · Research",
            exact: true,
          });
          await expect(first).toHaveAttribute("transform", firstPosition);
          await click("Edit persona");
          await shot("edit-persona");
          await save();
          await first.press("Enter");
          await expect(panel).toBeVisible();
          await shot("node-panel");
          await panel
            .getByRole("button", { name: "Add link from this persona" })
            .click();
          await dialog.getByLabel("Search Other persona").fill(handles[1]);
          await dialog
            .getByLabel("Other persona", { exact: true })
            .selectOption(ids[1]);
          await dialog
            .getByLabel("Link type")
            .selectOption("profile_cross_link");
          await dialog
            .getByLabel("Rationale")
            .fill("The two profiles reference one another.");
          await shot("add-link");
          await save();
          await expect(
            map.getByText("2 personas · 1 connection"),
          ).toBeVisible();
          await expect(first).toHaveAttribute("transform", firstPosition);
          await panel.getByRole("button", { name: "Close" }).click();
          await map
            .getByRole("button", { name: /profile cross link between/ })
            .press("Enter");
          await shot("edge-panel");
          await panel.getByRole("button", { name: "Edit link" }).click();
          await dialog.getByLabel("Link type").selectOption("other");
          await shot("edit-link");
          await save();
          await expect(
            panel.getByRole("heading", { name: "other", exact: true }),
          ).toBeVisible();
          await expect(
            page
              .getByRole("row")
              .filter({ hasText: "The two profiles reference one another." }),
          ).toContainText("other", { ignoreCase: true });
          await panel.getByRole("button", { name: "Delete link" }).click();
          await shot("delete-link");
          await save("Delete link");
          await expect(
            map.getByText("2 personas · 0 connections"),
          ).toBeVisible();
          await expect(
            page.getByText("No evidence links recorded"),
          ).toBeVisible();
          await click("Create link");
          await shot("section-create-link");
          await dialog.getByRole("button", { name: "Cancel" }).click();
          await page
            .getByRole("link", { name: handles[0], exact: true })
            .first()
            .click();
          await expect(page).toHaveURL(new RegExp("/personas/" + ids[0] + "$"));
          await click("Delete persona");
          await shot("delete-persona");
          await save("Delete persona");
          await expect(page).toHaveURL(new RegExp("/actors/" + actor + "$"));
          await expect(
            map.getByText("1 persona · 0 connections"),
          ).toBeVisible();
          await click("Delete persona");
          await save("Delete persona");
          await expect(map.getByText("No personas recorded")).toBeVisible();
          await click("Delete actor");
          await shot("delete-actor");
          await save("Delete actor");
          await expect(page).toHaveURL(/\/actors$/);
          await expect(
            page.getByText("Delete actor · saved", { exact: true }),
          ).toBeVisible();
        } finally {
          for (const r of records.reverse()) {
            const response = await page.request.delete(r.path + "/" + r.id);
            expect([204, 404]).toContain(response.status());
          }
        }
      },
    );
  }
