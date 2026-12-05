import { test, expect } from "@playwright/test";
import { signInFixture } from "./auth-helpers";

test("follow a handle through its signed message and shared key", async ({
  page,
}) => {
  await signInFixture(page, "member");
  await page.goto("/personas");
  await page.getByLabel("Handle", { exact: true }).fill("fixture-user-1");
  await expect(page).toHaveURL(/q=fixture-user-1/);
  await page.getByRole("link", { name: "fixture-user-1", exact: true }).click();
  await expect(page.getByText("Synthetic signed fixture.")).toBeVisible();
  await page.getByLabel("Signature").selectOption("false");
  await page.getByRole("button", { name: "Filter messages" }).click();
  await expect(page.getByText("No messages match this filter")).toBeVisible();
  await page.goBack();
  await page.getByRole("link", { name: "Signed · Signing key" }).click();
  await expect(
    page.getByRole("heading", { name: "Shared by 2 personas" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "fixture-user-2", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "fixture-user-2", exact: true }),
  ).toBeVisible();
});
test("search a key ID and open its fingerprint from the directory", async ({
  page,
}) => {
  await signInFixture(page, "member");
  await page.goto("/search");
  await expect(page.getByText("Type at least 2 characters")).toBeVisible();
  await page
    .getByRole("textbox", { name: "Search records" })
    .fill("FA".repeat(8));
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "PGP keys · 1" }),
  ).toBeVisible();
  await page.goto("/pgp-keys?fingerprint=" + "FA".repeat(8));
  await page.getByRole("link", { name: /FAFA FAFA/ }).click();
  await expect(
    page.getByRole("heading", {
      name: "Public key · " + "FA".repeat(8),
      exact: true,
    }),
  ).toBeVisible();
});

test("keyboard search opens full results and preserves a shareable query", async ({
  page,
}) => {
  await signInFixture(page, "member");
  await page.keyboard.press("Control+k");
  const input = page.getByPlaceholder("Search records…");
  await input.fill("fixture-user-2");
  await expect(
    page.getByRole("option", { name: /fixture-user-2/ }),
  ).toBeVisible();
  await input.press("End");
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=fixture-user-2$/);
  await expect(page.locator("main mark").first()).toHaveText("fixture-user-2");
});
