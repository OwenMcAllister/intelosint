import { test, expect } from "@playwright/test";
import { createTestUser, localAuthAdmin } from "../users";
import { e2eOrigin } from "../ports";
import { fixtures, submitLogin } from "./auth-helpers";

test("settings updates the profile, shell picture, theme and password", async ({
  browser,
}) => {
  const user = await createTestUser(false, e2eOrigin);
  const context = await browser.newContext({ baseURL: e2eOrigin });
  try {
    const current = crypto.randomUUID(),
      next = crypto.randomUUID();
    const update = await localAuthAdmin().auth.admin.updateUserById(user.id, {
      password: current,
    });
    expect(update.error).toBeNull();
    const page = await context.newPage();
    await page.goto("/login?next=/settings");
    await submitLogin(page, user.email, current);
    await expect(page).toHaveURL(/\/settings$/);
    const username = page.getByLabel("Username", { exact: true });
    await username.fill(fixtures.member.username);
    await page.getByRole("button", { name: "Save username" }).click();
    await expect(page.locator("main [role=alert]:visible")).toContainText(
      "taken",
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      "**/api/me",
      async (route) => {
        if (route.request().method() === "PATCH") await gate;
        await route.continue();
      },
      { times: 1 },
    );
    await username.fill(user.username + "-edited");
    await page.getByRole("button", { name: "Save username" }).click();
    await username.fill("newer draft");
    release();
    await expect(
      page.getByText(user.username + "-edited", { exact: true }),
    ).toBeVisible();
    await expect(username).toHaveValue("newer draft");
    const sidebar = page.locator('[data-slot="sidebar"] img');
    const data = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC",
      "base64",
    );
    await page
      .getByLabel("Picture file")
      .setInputFiles({
        name: "discard.png",
        mimeType: "image/png",
        buffer: data,
      });
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(
      page.getByRole("button", { name: "Upload picture" }),
    ).toHaveCount(0);
    let prior = "";
    for (const byte of [1, 2]) {
      await page.getByLabel("Picture file").setInputFiles({
        name: "test.png",
        mimeType: "image/png",
        buffer: Buffer.concat([data, Buffer.from([byte])]),
      });
      await page.getByRole("button", { name: "Upload picture" }).click();
      await expect(sidebar).toBeVisible();
      await expect(sidebar).not.toHaveAttribute("src", prior);
      prior = (await sidebar.getAttribute("src"))!;
    }
    await page.clock.install();
    await page.reload();
    await expect(sidebar).toBeVisible();
    prior = (await sidebar.getAttribute("src"))!;
    // Storage tokens have second precision. Let the server clock advance before renewal.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await page.clock.fastForward(241_000);
    await expect(sidebar).not.toHaveAttribute("src", prior);
    expect(
      (await page.request.get((await sidebar.getAttribute("src"))!)).status(),
    ).toBe(200);
    await page.getByRole("button", { name: "Remove picture" }).click();
    await expect(sidebar).toHaveCount(0);
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Dark", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page
      .getByText("Change password", { exact: true })
      .filter({ visible: true })
      .click();
    await page
      .getByLabel("Current password")
      .filter({ visible: true })
      .fill("incorrect-current");
    await page.getByLabel("New password").filter({ visible: true }).fill(next);
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page.locator("main [role=alert]:visible")).toContainText(
      "verify",
    );
    await page
      .getByLabel("Current password")
      .filter({ visible: true })
      .fill(current);
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page.getByText("Password changed.")).toBeVisible();
    await page
      .getByRole("main")
      .getByRole("button", { name: "Sign out" })
      .click();
    await expect(page).toHaveURL(/\/login$/);
    await submitLogin(page, user.email, next);
    await expect(
      page.getByRole("heading", { name: "Dashboard" }),
    ).toBeVisible();
  } finally {
    await context.close();
    await user.cleanup();
  }
});
