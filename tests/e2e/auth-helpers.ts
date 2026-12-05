import { expect, type Page } from "@playwright/test";

export const fixtures = {
  admin: { username: "fixture-admin", email: "admin@fixture.example.test" },
  member: {
    username: "fixture-regular",
    email: "regular@fixture.example.test",
  },
};
export const fixturePassword = "Fixture-local-only-426!";
export async function submitLogin(page: Page, email: string, password: string) {
  await page.getByLabel("email", { exact: true }).fill(email);
  await page.getByLabel("password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
export async function signInFixture(page: Page, role: keyof typeof fixtures) {
  await page.goto("/login");
  await submitLogin(page, fixtures[role].email, fixturePassword);
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
}
export async function submitSignup(
  page: Page,
  username: string,
  email: string,
) {
  await page.getByLabel("username", { exact: true }).fill(username);
  await page.getByLabel("email", { exact: true }).fill(email);
  await page.getByLabel("password", { exact: true }).fill(fixturePassword);
  await page
    .getByRole("button", { name: "Create an account", exact: true })
    .click();
}
// Substitute only the server action's result in the real Flight response.
// The production form then handles the same no-session result as signUp().
export async function simulateConfirmation(page: Page) {
  await page.route("**/signup", async (route) => {
    if (!route.request().headers()["next-action"]) return route.continue();
    const response = await route.fetch();
    const body = await response.text();
    const rejected = JSON.stringify({
      ok: false,
      field: "username",
      message: "That username is taken.",
    });
    expect(body).toContain(rejected);
    await route.fulfill({
      response,
      body: body.replace(
        rejected,
        JSON.stringify({ ok: true, needsEmailConfirmation: true }),
      ),
    });
  });
  await submitSignup(page, fixtures.member.username, "reader@example.test");
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
}

export async function denseFixture(page: Page) {
  const response = await page.request.get("/api/actors?q=Fixture%20Group");
  expect(response.ok()).toBe(true);
  const actors: {id: string; persona_count: number}[] = await response.json();
  return actors.find(actor => actor.persona_count === 16)!.id;
}
