import { expect, it } from "vitest";
import { postingInstant } from "@/app/lib/dataset-input";
import { messageKey } from "@/app/lib/import/model";

it("compares offset instants at six fractional digits", () => {
  for (const fraction of ["", ".123", ".123000", ".123000099", ".1239999"]) {
    const utc = "2026-03-01T10:00:00" + fraction + "Z";
    const local = "2026-03-01T15:30:00" + fraction + "+05:30";
    const canonical = "2026-03-01T10:00:00." + fraction.slice(1, 7).padEnd(6, "0") + "Z";
    expect(postingInstant.parse(local)).toBe(canonical);
    expect(messageKey("p", utc)).toBe(messageKey("p", canonical));
  }
  expect(messageKey("p", "2026-03-01T10:00:00.1239999Z"))
    .not.toBe(messageKey("p", "2026-03-01T10:00:00.1230000Z"));
});
