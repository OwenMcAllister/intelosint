import { describe, it, expect } from "vitest";
import example from "../public/import-example.json";
import { parseFile, plan, actorKey } from "../app/lib/import/model";
describe("bulk import", () => {
  it("resolves all six sections and propagates missing references", () => {
    const { rows, issues } = parseFile(JSON.stringify(example));
    expect(issues).toEqual([]);
    expect(plan(rows, new Map()).every((r) => r.status === "will create")).toBe(
      true,
    );
    expect(plan(rows.slice(1), new Map()).at(-1)?.status).toBe("blocked");
    expect(
      plan(rows, new Map([[actorKey(example.actors[0].name), "a"]]))[0].status,
    ).toBe("already exists");
  });
  it("accepts spreadsheet quoting, rejects unsafe keys and identifies bad fields", () => {
    expect(
      parseFile('name,aliases,summary\r\n"Example, Inc",a;b,"A ""note"""', true)
        .rows[0].body,
    ).toEqual({
      name: "Example, Inc",
      aliases: ["a", "b"],
      summary: 'A "note"',
    });
    expect(
      parseFile('{"actors":[{"name":"a","__proto__":{}}]}').issues[0],
    ).toContain("forbidden");
    expect(parseFile('{"actors":[{"name":""}]}').issues[0]).toContain(
      "actors row 1 name",
    );
    expect(
      parseFile('{"actors":[{"name":"x"},{"name":"x"}]}').issues[0],
    ).toContain("Duplicate");
  });
});

it("reports write failures once and blocks dependent writes", async () => {
  const { run } = await import("../app/lib/import/live");
  const { vi } = await import("vitest");
  const { rows } = parseFile(
    JSON.stringify({ actors: example.actors, personas: example.personas }),
  );
  const send = vi
    .fn()
    .mockResolvedValue(
      Response.json({ error: { message: "Actor rejected" } }, { status: 400 }),
    );
  vi.stubGlobal("fetch", send);
  try {
    const outcomes: import("../app/lib/import/live").Outcome[] = [];
    await run(rows, new Map(), new AbortController().signal, (r) =>
      outcomes.push(r),
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(outcomes.map((r) => r.message)).toEqual([
      "Actor rejected",
      expect.stringContaining("Blocked by actor"),
      expect.stringContaining("Blocked by actor"),
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("identifies reversed observations in the preview", () => {
  const result = parseFile(
    JSON.stringify({
      personas: [
        {
          platform: "p",
          handle: "h",
          first_seen: "2025-03-07",
          last_seen: "2024-01-03",
        },
      ],
    }),
  );
  expect(result.issues).toEqual([expect.stringContaining("last_seen")]);
  expect(result.rows).toHaveLength(0);
});

it("looks up one exact persona and rechecks messages from a completed preview", async () => {
  const { snapshot, run } = await import("../app/lib/import/live");
  const { vi } = await import("vitest");
  const persona = { platform: "Example", handle: 'A,B"c' };
  const posted_at = "2024-01-02T03:04:05Z";
  const { rows } = parseFile(
    JSON.stringify({ messages: [{ persona, posted_at }] }),
  );
  const id = crypto.randomUUID();
  let exists = false;
  const fetch = vi.fn(async (path: string, init: RequestInit) => {
    if (path === "/api/import/lookup") {
      expect(JSON.parse(String(init.body))).toEqual([
        { kind: "persona", ...persona },
      ]);
      return Response.json([[rows[0].refs.persona, id]]);
    }
    expect(path).toContain("/api/personas/" + id + "/messages");
    if (init.method === "GET")
      return Response.json(exists ? [{ id: "m", posted_at }] : []);
    exists = true;
    return Response.json({ id: "m" }, { status: 201 });
  });
  vi.stubGlobal("fetch", fetch);
  try {
    const first = await snapshot(rows),
      second = await snapshot(rows);
    const outcomes: string[] = [];
    for (const preview of [first, second])
      await run(rows, preview, new AbortController().signal, (r) =>
        outcomes.push(r.status),
      );
    expect(outcomes).toEqual(["created", "skipped-duplicate"]);
    fetch.mockRejectedValueOnce(new Error("Lookup unavailable"));
    await expect(run(rows, second, new AbortController().signal, r => {
      expect(r.message).toBe("Lookup unavailable");
      outcomes.push(r.status);
    })).rejects.toThrow("Lookup unavailable");
    expect(outcomes.at(-1)).toBe("not-attempted");
  } finally {
    vi.unstubAllGlobals();
  }
});
