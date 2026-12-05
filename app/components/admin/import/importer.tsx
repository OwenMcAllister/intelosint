"use client";
import { useState, useRef, useEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/app/components/ui/button";
import { byteCap, parseFile, plan, sections } from "@/app/lib/import/model";
import { snapshot, run, type Outcome } from "@/app/lib/import/live";

const subscribe = () => () => {};

export function Importer() {
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const router = useRouter(),
    lock = useRef(false),
    controller = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<
    "idle" | "checking" | "ready" | "running" | "done" | "failed"
  >("idle");
  const [fileName, setFileName] = useState(""),
    [issues, setIssues] = useState<string[]>([]),
    [preview, setPreview] = useState<ReturnType<typeof plan>>([]),
    [live, setLive] = useState(new Map<string, string>()),
    [results, setResults] = useState<Outcome[]>([]);
  const [page, setPage] = useState(0);
  useEffect(() => () => controller.current?.abort(), []);
  const busy = phase === "checking" || phase === "running";
  async function check(file?: File) {
    if (!file || lock.current) return;
    lock.current = true;
    setPhase("checking");
    setFileName(file.name);
    setIssues([]);
    setResults([]);
    setPreview([]);
    setPage(0);
    try {
      if (file.size > byteCap) throw Error("Maximum file size is 2 MiB.");
      const { rows, issues } = parseFile(
        await file.text(),
        /\.csv$/i.test(file.name),
      );
      if (issues.length) {
        setIssues(
          issues.map((issue) =>
            issue.replace(
              /(\w+): Too small: expected string to have >=1 characters/i,
              "$1 — enter a value for this field.",
            ),
          ),
        );
        setPhase("idle");
        return;
      }
      const records = await snapshot(rows);
      setLive(records);
      setPreview(plan(rows, records));
      setPhase("ready");
    } catch (e) {
      setIssues([e instanceof Error ? e.message : "Could not check the file."]);
      setPhase("idle");
    } finally {
      lock.current = false;
    }
  }
  async function start() {
    if (
      lock.current ||
      (phase !== "ready" && phase !== "failed") ||
      preview.some((p) => p.status === "blocked")
    )
      return;
    lock.current = true;
    controller.current = new AbortController();
    setIssues([]);
    setResults([]);
    setPhase("running");
    setPage(0);
    try {
      await run(
        preview.map((p) => p.row),
        live,
        controller.current.signal,
        (result) => setResults((current) => [...current, result]),
      );
      setPhase("done");
    } catch (error) {
      setPhase("failed");
      setIssues([error instanceof Error ? error.message : "Import failed."]);
    } finally {
      lock.current = false;
      router.refresh();
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ file: fileName, results }, null, 2)], {
        type: "application/json",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "import-results.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const showingResults = phase === "running" || phase === "done" || phase === "failed";
  const entries = showingResults
    ? results
    : preview.map(({ row, status, reason }) => ({
        ...row,
        status,
        message: reason,
        href: "",
      }));
  const total = Math.max(issues.length, entries.length);
  const planSummary = (
    <div className="grid gap-2 sm:grid-cols-3">
      {sections
        .filter((s) => preview.some((p) => p.row.section === s))
        .map((s) => (
          <div key={s} className="rounded-md border p-3">
            <h3 className="font-mono text-sm">{s}</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {["will create", "already exists", "blocked"]
                .map(
                  (status) =>
                    preview.filter(
                      (p) => p.row.section === s && p.status === status,
                    ).length +
                    " " +
                    status,
                )
                .join(" · ")}
            </p>
          </div>
        ))}
    </div>
  );
  return (
    <div className="space-y-5">
      <section
        className="space-y-3 rounded-lg border border-dashed bg-card p-5"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void check(e.dataTransfer.files[0]);
        }}
      >
        <label
          className="block cursor-pointer rounded-md border p-2 font-medium focus-within:ring-2"
          htmlFor="import-file"
        >
          Choose or drop a JSON or CSV file{" "}
          {fileName && (
            <span className="block break-all font-mono text-sm">
              {fileName}
            </span>
          )}
          <input
            id="import-file"
            className="sr-only"
            type="file"
            accept=".json,.csv"
            disabled={!hydrated || busy}
            onChange={(e) => {
              void check(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        <a className="text-sm underline" download href="/import-example.json">
          Download example JSON
        </a>
      </section>

      {phase === "checking" && (
        <p role="status">Validating file and resolving references…</p>
      )}
      {issues.length > 0 && (
        <section role="alert">
          <h2 className="font-semibold">
            {phase === "failed" ? "Import failed" : `Validation problems (${issues.length})`}
          </h2>
          <ul className="list-inside list-disc break-words">
            {issues.slice(page * 25, (page + 1) * 25).map((s, i) => (
              <li key={i}>{s.slice(0, 350)}</li>
            ))}
          </ul>
        </section>
      )}
      {!showingResults && preview.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Dry-run preview</h2>
          {planSummary}
          {phase === "ready" && (
            <Button
              disabled={preview.some((p) => p.status === "blocked")}
              onClick={start}
            >
              Run import
            </Button>
          )}
        </section>
      )}
      {showingResults && (
        <section aria-live="polite" className="space-y-2">
          <h2 className="font-semibold">
            {phase === "failed" ? "Import stopped" : phase === "done" ? "Import results" : "Importing records"}
          </h2>
          {phase === "failed" && <Button onClick={start}>Retry import</Button>}
          <progress
            aria-label="Import progress"
            className="w-full"
            value={results.length}
            max={preview.length}
          />
          <p>
            {results.filter(r => r.status !== "not-attempted").length} / {preview.length} processed ·{" "}
            {["created", "skipped-duplicate", "failed", "cancelled", "not-attempted"]
              .map(
                (s) => results.filter((r) => r.status === s).length + " " + s,
              )
              .join(" · ")}
          </p>
          {phase === "running" ? (
            <Button
              variant="outline"
              onClick={() => controller.current?.abort()}
            >
              Cancel remaining rows
            </Button>
          ) : (
            <Button variant="outline" onClick={download}>
              Download result log
            </Button>
          )}
        </section>
      )}
      {showingResults && (
        <details>
          <summary className="cursor-pointer text-sm">Original plan</summary>
          {planSummary}
        </details>
      )}
      {!!entries.length && (
        <table className="w-full table-fixed text-left text-sm">
          <thead>
            <tr>
              {["Source row", "Record", "Outcome"].map((h) => (
                <th key={h} className="border-b p-2">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.slice(page * 25, (page + 1) * 25).map((r) => (
              <tr key={r.section + r.number} className="border-b align-top">
                <td className="break-all p-2 font-mono">
                  {r.section} #{r.number}
                </td>
                <td className="break-words p-2">
                  {r.href ? (
                    <Link className="underline" href={r.href}>
                      {r.label.slice(0, 100)}
                    </Link>
                  ) : (
                    r.label.slice(0, 100)
                  )}
                </td>
                <td className="break-words p-2">
                  {r.status}
                  {r.message && <p>{r.message.slice(0, 300)}</p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {total > 25 && (
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span>
            Page {page + 1} of {Math.ceil(total / 25)}
          </span>
          <Button
            variant="outline"
            disabled={(page + 1) * 25 >= total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
