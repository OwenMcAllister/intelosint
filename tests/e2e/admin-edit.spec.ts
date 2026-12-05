import { randomUUID, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { signInFixture } from "./auth-helpers";
test("members see no dataset editing controls", async ({ page }) => {
  await signInFixture(page, "member");
  await page.goto("/personas");
  await expect(
    page.getByRole("heading", { name: "Personas", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "New persona" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Edit persona" })).toHaveCount(
    0,
  );
});
test("curate a persona, key and evidence at phone width", async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  await signInFixture(page, "admin");
  const handle = "a1-" + randomUUID(),
    fp = randomBytes(20).toString("hex");
  const records: { path: string; id: string }[] = [];
  const dialog = page.getByRole("dialog");
  const open = async (name: string) => {
    const group = /avatar|Delete persona/.test(name)
      ? "Persona"
      : name === "Detach key"
        ? "Key"
        : /^(Edit|Delete) link$/.test(name)
          ? "Link"
          : /^(Edit|Delete) message$/.test(name)
            ? "Message"
            : null;
    if (group)
      await page
        .getByRole("button", { name: group + " actions", exact: true })
        .first()
        .click();
    await page.getByRole("button", { name, exact: true }).first().click();
  };
  const submit = async (name = "Save") => {
    await dialog.getByRole("button", { name, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    // A parked desktop pointer can keep a mobile toast open over the next control.
    await page.mouse.move(0, 0);
  };
  const capture = async (path: string) => {
    const response = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === path &&
        r.request().method() === "POST" &&
        r.status() === 201,
    );
    await submit();
    const { id } = await (await response).json();
    records.push({ path: path.endsWith("/messages") ? "/api/messages" : path, id });
    return id as string;
  };
  try {
    await page.goto("/pgp-keys");
    await open("New PGP key");
    await dialog.getByLabel("Fingerprint").fill("1234");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByLabel("Fingerprint")).toHaveAccessibleDescription(
      /40 or 64 hexadecimal digits/,
    );
    await dialog
      .getByLabel("Fingerprint")
      .fill("0x" + fp.match(/.{4}/g)!.join(" "));
    await expect(dialog.locator("output")).toHaveText(fp.toUpperCase());
    const key = await capture("/api/pgp-keys");
    await open("New PGP key");
    await dialog.getByLabel("Fingerprint").fill(fp);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("already exists");
    await expect(dialog.getByLabel("Fingerprint")).toHaveValue(fp);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.goto("/personas");
    await open("New persona");
    await dialog.getByLabel("Platform", { exact: true }).fill("A1 test");
    await dialog.getByLabel("Handle", { exact: true }).fill(handle);
    await dialog.getByLabel("First seen").fill("2025-01-02");
    await dialog.getByLabel("Last seen").fill("2025-01-01");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByLabel("Last seen")).toHaveAccessibleDescription(
      /on or after/,
    );
    await dialog.getByLabel("Last seen").fill("2025-01-02");
    const id = await capture("/api/personas");
    await open("New persona");
    await dialog.getByLabel("Platform", { exact: true }).fill("A1 test");
    await dialog.getByLabel("Handle", { exact: true }).fill(handle);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      dialog.getByLabel("Handle", { exact: true }),
    ).toHaveAccessibleDescription("A matching record already exists.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.goto("/personas/" + id);
    await open("Edit persona");
    await dialog.getByLabel("Notes").fill("Disposable evidence");
    await submit();
    await expect(
      page.getByText("Disposable evidence", { exact: true }),
    ).toBeVisible();
    await open("Upload avatar");
    await dialog.locator("input[type=file]").setInputFiles({
      name: "test.gif",
      mimeType: "image/gif",
      buffer: Buffer.from(
        "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
        "base64",
      ),
    });
    await submit();
    await open("Replace avatar");
    await dialog.locator("input[type=file]").setInputFiles({
      name: "replacement.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC",
        "base64",
      ),
    });
    await dialog
      .getByLabel("Image source URL")
      .fill("https://example.test/a1.png");
    await submit();
    await open("Remove avatar");
    await submit("Remove avatar");
    await open("Attach key");
    await dialog.getByLabel("Search Public key").fill(fp);
    await dialog.getByLabel("Public key", { exact: true }).selectOption(key);
    await submit();
    await open("Attach key");
    await dialog.getByLabel("Search Public key").fill(fp);
    await dialog.getByLabel("Public key", { exact: true }).selectOption(key);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      dialog.getByLabel("Public key", { exact: true }),
    ).toHaveAccessibleDescription("A matching record already exists.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await open("Detach key");
    await submit("Detach key");
    const keys = page.locator("section").filter({
      has: page.getByRole("heading", { name: "PGP keys", exact: true }),
    });
    await expect(keys.getByText("None recorded", { exact: true })).toBeVisible();
    await open("Add message");
    await dialog.getByLabel(/Posted at/).fill("2026-03-13T10:00");
    await dialog.getByLabel("Excerpt").fill("Disposable excerpt");
    await expect(dialog.getByText("18 / 500 characters")).toBeVisible();
    await dialog.getByLabel("PGP signed").check();
    await dialog.getByLabel("Search Signing key").fill(fp);
    await dialog.getByLabel("Signing key", { exact: true }).selectOption(key);
    await dialog.getByRole("button", { name: "Add metadata row" }).click();
    await dialog.getByLabel("Metadata key", { exact: true }).fill("record");
    await dialog.getByLabel("Value", { exact: true }).fill("test");

    await dialog.getByRole("button", { name: "Add metadata row" }).click();
    await dialog
      .getByLabel("Metadata key", { exact: true })
      .nth(1)
      .fill("record");
    await expect(dialog.getByRole("alert")).toHaveText(
      "Choose a unique metadata key.",
    );
    await dialog
      .getByRole("button", { name: "Remove metadata row" })
      .nth(1)
      .click();
    const messageId = await capture("/api/personas/" + id + "/messages");
    await open("Edit message");
    await expect(dialog.getByLabel("Excerpt")).toHaveValue(
      "Disposable excerpt",
    );
    await expect(dialog.getByLabel("PGP signed")).toBeChecked();
    await dialog.getByLabel("Signing key", { exact: true }).selectOption("");
    const citation = "https://example.test/independent";
    const original = await page.request.patch("/api/messages/" + messageId, {
      data: {url: citation, posted_at: "2026-10-25T01:30:45.123456Z"},
    });
    expect(original.ok()).toBe(true);
    await dialog.getByLabel("Excerpt").fill("Corrected signed excerpt");
    const corrected = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/messages/" + messageId && r.request().method() === "PATCH",
    );
    await submit();
    expect(await (await corrected).json()).toMatchObject({
      id: messageId,
      excerpt: "Corrected signed excerpt",
      url: citation,
      posted_at: (await original.json()).posted_at,
    });
    await expect(
      page.getByText("Corrected signed excerpt", { exact: true }),
    ).toBeVisible();
    await open("Edit message");
    await expect(dialog.getByLabel("Signing key", { exact: true })).toHaveValue(
      "",
    );
    await expect(dialog.getByLabel("PGP signed")).toBeChecked();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await open("Delete message");
    await submit("Delete message");
    await open("Add message");
    await dialog.getByLabel(/Posted at/).fill("2026-03-13T10:01");
    await dialog.getByLabel("PGP signed").check();
    await dialog.getByLabel("Excerpt").fill("Signed with an unknown key");
    await submit();
    await open("Edit message");
    await expect(dialog.getByLabel("PGP signed")).toBeChecked();
    await expect(dialog.getByLabel("Signing key", { exact: true })).toHaveValue(
      "",
    );
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await open("Delete message");
    await submit("Delete message");
    const other = await page.request.post("/api/personas", {
      data: { handle: handle + "-other", platform: "A1 test" },
    });
    expect(other.ok()).toBeTruthy();
    const otherId = (await other.json()).id;
    records.push({ path: "/api/personas", id: otherId });
    await open("Create link");
    await dialog.getByLabel("Search Other persona").fill(handle + "-other");
    await dialog
      .getByLabel("Other persona", { exact: true })
      .selectOption(otherId);
    await dialog.getByLabel("Rationale").fill("Disposable link");
    await submit();
    await open("Create link");
    await dialog.getByLabel("Search Other persona").fill(handle + "-other");
    await dialog
      .getByLabel("Other persona", { exact: true })
      .selectOption(otherId);
    await dialog.getByLabel("Rationale").fill("Duplicate");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      dialog.getByLabel("Other persona", { exact: true }),
    ).toHaveAccessibleDescription("A matching record already exists.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await open("Edit link");
    await dialog.getByLabel("Rationale").fill("Updated rationale");
    await submit();
    await open("Delete link");
    await submit("Delete link");
    await page.goto("/personas/" + id.toUpperCase());
    await open("Delete persona");
    await expect(dialog).toContainText(
      "0 links, 0 key attachments and 0 messages",
    );
    await submit("Delete persona");
    await expect(page).toHaveURL(/\/personas$/);
    await page.goto("/pgp-keys/" + key);
    await open("Add armored key");
    const armor =
      "-----BEGIN PGP PUBLIC KEY BLOCK-----\nfixture\n-----END PGP PUBLIC KEY BLOCK-----";
    await dialog.getByLabel("Armored public key").fill(armor);
    await submit();
    await open("Replace armored key");
    await expect(dialog.getByLabel("Armored public key")).toHaveValue(armor);
    const replacement = armor.replace("fixture", "replacement");
    await dialog.getByLabel("Armored public key").fill(replacement);
    await submit();
    await page.reload();
    await open("Replace armored key");
    await expect(dialog.getByLabel("Armored public key")).toHaveValue(replacement);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await open("Delete key");
    await submit("Delete key");
  } finally {
    for (const r of records.reverse()) {
      const response = await page.request.delete(r.path + "/" + r.id);
      expect([204, 404]).toContain(response.status());
    }
  }
});
