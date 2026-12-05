import { expect, type Locator } from "@playwright/test";

export async function expectClearRoutes(region: Locator) {
  const edges = region
    .locator("svg[aria-label] > g[role=button]")
    .filter({ has: region.page().locator('path[stroke="transparent"]') });
  await expect(edges.first()).toBeAttached();
  const problems = await region.evaluate((element) => {
    const cards = Array.from(
      element.querySelectorAll<SVGRectElement>("g[data-node] > rect"),
    ).map((rect) => ({
      id: rect.parentElement!.getAttribute("data-node"),
      name: rect
        .parentElement!.getAttribute("aria-label")!
        .replace(/^Inspect /, ""),
      box: rect.getBoundingClientRect(),
    }));
    return Array.from(
      element.querySelectorAll<SVGPathElement>(
        'path[stroke="transparent"], path[data-spoke]',
      ),
    ).flatMap((path) => {
      const spoke = path.getAttribute("data-spoke");
      const label = spoke ?? path.parentElement!.getAttribute("aria-label")!;
      const length = path.getTotalLength(),
        matrix = path.getScreenCTM()!;
      const at = (distance: number) =>
        path.getPointAtLength(distance).matrixTransform(matrix);
      const near = (x: number, y: number, box: DOMRect, tolerance: number) =>
        x >= box.left - tolerance &&
        x <= box.right + tolerance &&
        y >= box.top - tolerance &&
        y <= box.bottom + tolerance;
      const endpoints = [at(0), at(length)].map((p) =>
        cards.filter((c) => near(p.x, p.y, c.box, 1)),
      );
      if (
        endpoints.some(
          (matches) =>
            matches.length !== 1 ||
            (spoke
              ? ![spoke, "@actor"].includes(matches[0].id!)
              : !label.includes(matches[0].name)),
        )
      )
        return [label];
      const others = cards.filter((c) => !endpoints.flat().includes(c));
      for (let d = 0; d < length; d += 2) {
        const p = at(d);
        if (others.some((c) => near(p.x, p.y, c.box, 1))) return [label];
      }
      return [];
    });
  });
  expect(problems).toEqual([]);
}
