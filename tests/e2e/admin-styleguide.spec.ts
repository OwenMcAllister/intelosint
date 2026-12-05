import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { fixtures, fixturePassword, submitLogin } from "./auth-helpers";
test("styleguide actor controls preserve aliases and expose deletion consequences", async ({
  page,
}) => {
  test.skip(
    !process.env.ADMIN_DEV_ORIGIN,
    "This route requires a development server.",
  );
  const origin = process.env.ADMIN_DEV_ORIGIN!;
  expect(new URL(origin).hostname).toBe("127.0.0.1");
  const name = "A1 actor " + randomUUID();
  await page.goto(origin + "/login");
  await submitLogin(page, fixtures.admin.email, fixturePassword);
  await page.waitForURL(origin + "/");
  await page.goto(origin + "/styleguide?actor=" + encodeURIComponent(name));
  const dialog = page.getByRole("dialog");
  const open = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  let id = "";
  try {
    await open("New actor");
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await dialog.getByLabel("Aliases").fill("Working alias");
    await dialog.getByLabel("Aliases").press("Enter");
    await dialog.getByLabel("Motivation").selectOption("other");
    const created = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" && r.url() === origin + "/api/actors",
    );
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    id = (await (await created).json()).id;
    await open("New actor");
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      dialog.getByLabel("Name", { exact: true }),
    ).toHaveAccessibleDescription("A matching record already exists.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await open("Edit actor");
    await expect(
      dialog.getByRole("button", { name: "Remove Working alias" }),
    ).toBeVisible();
    await dialog.getByLabel("Summary").fill("Temporary actor");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await open("Delete actor");
    await expect(dialog).toContainText("0 personas will become unattributed");
    await dialog
      .getByRole("button", { name: "Delete actor", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Edit actor", exact: true }),
    ).toHaveCount(0);
  } finally {
    if (id) {
      const response = await page.request.delete(origin + "/api/actors/" + id);
      expect([204, 404]).toContain(response.status());
    }
  }
});
