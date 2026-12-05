import { expect, test } from "@playwright/test";
import { localAuthAdmin } from "../users";
import {
  fixturePassword,
  fixtures,
  signInFixture,
  submitLogin,
  submitSignup,
  simulateConfirmation,
} from "./auth-helpers";

test("signup validates username and creates a signed-in profile", async ({
  page,
}) => {
  const username = "browser-" + crypto.randomUUID();
  const email = username + "@example.test";
  const admin = localAuthAdmin();
  try {
    await page.goto("/signup");
    await expect(
      page.getByLabel("password", { exact: true }),
    ).toHaveAccessibleDescription("Minimum 8 characters.");
    await submitSignup(page, fixtures.member.username, email);
    await expect(page.locator("#username-error")).toHaveText(
      "That username is taken.",
    );
    await submitSignup(page, username, email);
    await expect(
      page.getByRole("heading", { name: "Dashboard", exact: true }),
    ).toBeVisible();
    const profile = await (await page.request.get("/api/me")).json();
    expect(profile).toMatchObject({ username, is_admin: false });
  } finally {
    const { data, error } = await admin
      .from("profiles")
      .select("id")
      .eq("username", username)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      const result = await admin.auth.admin.deleteUser(data.id);
      if (result.error) throw result.error;
    }
  }
});
test("wrong password is attached to the password field and next is preserved", async ({
  page,
}) => {
  await page.goto("/login?next=/actors");
  await submitLogin(page, fixtures.member.email, "incorrect-password");
  await expect(page.locator("#password-error")).toHaveText(
    "The email or password is incorrect.",
  );
  await submitLogin(page, fixtures.member.email, fixturePassword);
  await expect(
    page.getByRole("heading", { name: "Actors", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/actors$/);
});
test("watchlist resumes after login and history stays protected after sign out", async ({
  page,
}) => {
  await page.goto("/watchlist");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/watchlist");
  await submitLogin(page, fixtures.member.email, fixturePassword);
  await expect(
    page.getByRole("heading", { name: "Watchlist", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Actors", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Actors", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Sign in", exact: true }),
  ).toBeVisible();
  expect((await page.request.get("/api/me")).status()).toBe(401);
});
for (const role of ["admin", "member"] as const) {
  test(role + " sidebar and mobile navigation", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInFixture(page, role);
    await page.locator('[data-slot="sidebar-trigger"]').click();
    await expect(
      page.getByText(fixtures[role].username, { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Overview" })).toHaveCount(
      role === "admin" ? 1 : 0,
    );
    await page.getByRole("link", { name: "Watchlist", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Watchlist", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
}
test("theme is applied before hydration on reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/login");
  await page.getByLabel("Color theme").selectOption("dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.route("**/_next/static/**/*.js", (route) => route.abort());
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveClass(/dark/);
});
test("confirmation-required signup and valid token hash", async ({ page }) => {
  await page.goto("/signup");
  await simulateConfirmation(page);
  const admin = localAuthAdmin();
  const email = "confirm-" + crypto.randomUUID() + "@example.test";
  const { data, error } = await admin.auth.admin.generateLink({
    type: "signup",
    email,
    password: fixturePassword,
  });
  if (error) throw error;
  try {
    await page.goto(
      "/auth/confirm?" +
        new URLSearchParams({
          type: "signup",
          token_hash: data.properties.hashed_token,
          next: "/watchlist",
        }),
    );
    await expect(
      page.getByRole("heading", { name: "Watchlist", exact: true }),
    ).toBeVisible();
    expect(await (await page.request.get("/api/me")).json()).toMatchObject({
      id: data.user.id,
    });
  } finally {
    const result = await admin.auth.admin.deleteUser(data.user.id);
    if (result.error) throw result.error;
  }
});
test("production styleguide returns 404", async ({ request }) => {
  expect((await request.get("/styleguide")).status()).toBe(404);
});

test("the palette reports an unavailable search without closing", async ({
  page,
}) => {
  await signInFixture(page, "member");
  await page.route("**/api/search?*", (route) =>
    route.fulfill({ status: 503, body: "Unavailable" }),
  );
  await page.getByRole("button", { name: /Search/ }).click();
  await page.getByPlaceholder("Search records…").fill("fixture");
  await expect(page.getByRole("dialog").getByRole("status")).toContainText(
    "Search is unavailable",
  );
});
