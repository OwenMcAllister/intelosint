import { expect, test } from "@playwright/test";
import { denseFixture, signInFixture } from "./auth-helpers";

test("phone evidence and short confirmations fit their content", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInFixture(page, "admin");
  await page.goto("/actors/" + await denseFixture(page));
  const handle = page
    .getByRole("cell")
    .getByRole("link", { name: "fixture-user-1", exact: true })
    .first();
  const box = await handle.boundingBox();
  expect(box!.height).toBeLessThan(48);
  await handle.click();
  const actions = page.getByRole("button", {
    name: "Persona actions",
    exact: true,
  });
  await actions.click();
  await page
    .getByRole("button", { name: "Delete persona", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  expect((await dialog.boundingBox())!.height).toBeLessThan(390);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(actions).toBeFocused();
  await page.goto("/admin");
  const newActor = page.getByRole("button", { name: "New actor", exact: true });
  await newActor.press("Enter");
  await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(newActor).toBeFocused();
});
