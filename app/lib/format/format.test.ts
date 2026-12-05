import { expect, it } from "vitest";
import {
  displayHandle,
  groupFingerprint,
  platformSlug,
  platformLabel,
  formatDate,
} from "./index";
it("strips a single collector prefix and preserves unknown namespaces", () => {
  expect(displayHandle("alias:Bronze Mohawk")).toBe("Bronze Mohawk");
  expect(displayHandle("website:https://fixture.invalid")).toBe(
    "https://fixture.invalid",
  );
  expect(displayHandle("x:x:sample")).toBe("x:sample");
  for (const handle of ["namespace:value", "constructor:value", "sample", ""])
    expect(displayHandle(handle)).toBe(handle);
});
it("formats metadata consistently across time zones", () => {
  expect(formatDate(null)).toBe("—");
  expect(formatDate("invalid")).toBe("—");
  expect(formatDate("2026-02-01T23:30:00-03:00")).toBe("2026-02-02");
  expect(groupFingerprint("ab cd12345")).toBe("ABCD 1234 5");
  expect(platformSlug("Official-record alias")).toBe("alias");
  expect(platformLabel("github")).toBe("GitHub");
});
