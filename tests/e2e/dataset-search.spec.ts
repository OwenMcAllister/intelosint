import { test, expect } from "@playwright/test";
import { signInFixture } from "./auth-helpers";
test("command palette returns fixture actors from the dataset API", async ({
  page,
}) => {
  await signInFixture(page, "member");
  await page.getByRole("button", { name: /Search/ }).click();
  await page.getByPlaceholder("Search records…").fill("Fixture Group");
  await expect(
    page.getByRole("option", { name: "Fixture Group Financial" }),
  ).toBeVisible();
});
