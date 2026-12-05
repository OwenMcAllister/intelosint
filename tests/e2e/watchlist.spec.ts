import { test, expect } from "@playwright/test";
import { createTestUser } from "../users";
import { e2eOrigin } from "../ports";

test("private watchlist supports add, notes, rollback and Undo", async ({
  browser,
}) => {
  const owner = await createTestUser(false, e2eOrigin);
  try {
    const reader = await createTestUser(false, e2eOrigin);
    try {
      const session = await browser.newContext({
        baseURL: e2eOrigin,
        storageState: owner.storageState(),
      });
      const other = await browser.newContext({
        baseURL: e2eOrigin,
        storageState: reader.storageState(),
      });
      try {
        const page = await session.newPage(),
          isolated = await other.newPage();
        await page.goto("/watchlist");
        await expect(
          page.getByRole("link", { name: "Browse actors" }),
        ).toHaveAttribute("href", "/actors");
        const name = "Fixture Group Financial";
        await page.getByLabel("Actor name or alias").fill(name);
        await page.getByRole("button", { name: "Find", exact: true }).click();
        const matches = page.getByRole("region", { name: "Actor matches" });
        await page.route(
          "**/api/watchlist/*",
          (route) => route.fulfill({ status: 503, body: "Unavailable" }),
          { times: 1 },
        );
        await matches
          .getByRole("button", { name: "Watch", exact: true })
          .click();
        await expect(
          page.getByText("Could not save your watchlist change. Try again."),
        ).toBeVisible();
        await matches
          .getByRole("button", { name: "Watch", exact: true })
          .click();
        const row = page.getByRole("article", { name });
        await expect(row).toBeVisible();
        await page.getByRole("link", { name: "Close results" }).click();
        await row.getByRole("button", { name: "Add note" }).click();
        await row.getByLabel("Private note").fill("Discard this draft");
        await row.getByRole("button", { name: "Cancel" }).click();
        await row.getByRole("button", { name: "Watching" }).click();
        await page.getByRole("menuitem", { name: "Edit note" }).click();
        await expect(row.getByLabel("Private note")).toHaveValue("");
        await row.getByLabel("Private note").fill("Revisit the cited source");
        await row.getByRole("button", { name: "Save note" }).click();
        await expect(row.getByText("Revisit the cited source")).toBeVisible();
        await page.reload();
        await expect(row.getByText("Revisit the cited source")).toBeVisible();
        await page.getByRole("link", { name: "Date added" }).click();
        await expect(page).toHaveURL(/sort=added/);
        await isolated.goto("/watchlist");
        await expect(
          isolated.getByRole("heading", { name: "Your watchlist is empty" }),
        ).toBeVisible();
        await expect(isolated.getByRole("article")).toHaveCount(0);
        await row.getByRole("button", { name: "Watching" }).click();
        await page.getByRole("menuitem", { name: "Remove" }).click();
        await expect(row).toHaveCount(0);
        await page.getByRole("button", { name: "Undo", exact: true }).click();
        await expect(row.getByText("Revisit the cited source")).toBeVisible();
        await row.getByRole("button", { name: "Watching" }).click();
        await page.getByRole("menuitem", { name: "Edit note" }).click();
        const dialog = row;
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await dialog.getByLabel("Private note").fill("");
        await dialog.getByRole("button", { name: "Save note" }).click();
        await expect(
          row.getByRole("button", { name: "Add note" }),
        ).toBeVisible();
        expect(
          (await (await page.request.get("/api/watchlist")).json())[0].note,
        ).toBeNull();
        await row.getByRole("button", { name: "Add note" }).click();
        await row.getByLabel("Private note").fill("Queued edit");
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route("**/api/watchlist/*", async (route) => {
          if (route.request().method() === "PUT") await gate;
          await route.continue();
        });
        const saving = page.waitForRequest((r) => r.method() === "PUT");
        await row.getByRole("button", { name: "Save note" }).click();
        await saving;
        await row.getByRole("button", { name: "Watching" }).click();
        await page.getByRole("menuitem", { name: "Remove" }).click();
        release();
        await expect(row).toHaveCount(0);
        expect(await (await page.request.get("/api/watchlist")).json()).toEqual(
          [],
        );
      } finally {
        await session.close();
        await other.close();
      }
    } finally {
      await reader.cleanup();
    }
  } finally {
    await owner.cleanup();
  }
});
