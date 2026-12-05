import { e2eOrigin } from "../ports";
import { test, expect } from "@playwright/test";
import { createTestUser } from "../users";

test("the authenticated shell displays its profile and signed avatar", async ({
  browser,
}) => {
  const user = await createTestUser(false, e2eOrigin);
  try {
    const context = await browser.newContext({
      storageState: user.storageState(),
    });
    const page = await context.newPage();
    const response = await page.goto(e2eOrigin + "/api/me");
    expect(await response?.json()).toMatchObject({ id: user.id });
    const upload = await context.request.put(e2eOrigin + "/api/me/avatar", {
      multipart: {
        file: {
          name: "avatar.png",
          mimeType: "image/png",
          buffer: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC",
            "base64",
          ),
        },
      },
    });
    expect(upload.status()).toBe(200);
    await page.goto(e2eOrigin + "/");
    await expect(page.getByText(user.username, { exact: true })).toBeVisible();
    const avatar = page.locator('[data-slot="avatar-image"]');
    await expect(avatar).toBeVisible();
    expect(
      await avatar.evaluate(
        (image) => image instanceof HTMLImageElement && image.naturalWidth,
      ),
    ).toBe(1);
    await context.close();
  } finally {
    await user.cleanup();
  }
});
