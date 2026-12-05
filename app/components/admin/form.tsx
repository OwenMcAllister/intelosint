"use client";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useId,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { useRouter, usePathname } from "next/navigation";
import { Ellipsis } from "lucide-react";
import { z } from "zod";
import { toast } from "sonner";
import { ResponsiveDialog } from "../controls";
import { Button } from "../ui/button";
import { ApiError } from "@/app/lib/api-client/fetcher";
import { listActors } from "@/app/lib/api-client/actors";
import { listPersonas } from "@/app/lib/api-client/personas";
import { listPgpKeys } from "@/app/lib/api-client/pgp-keys";
import { normalizeFingerprint } from "@/app/lib/fingerprint";
const Admin = createContext(false);
export function AdminProvider({
  isAdmin,
  children,
}: {
  isAdmin: boolean;
  children: ReactNode;
}) {
  return <Admin.Provider value={isAdmin}>{children}</Admin.Provider>;
}
export const useAdmin = () => useContext(Admin);
const ActionGroup =
  createContext<React.RefObject<HTMLButtonElement | null> | null>(null);
export function RowActions({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const id = useId(),
    trigger = useRef<HTMLButtonElement>(null);
  const admin = useAdmin();
  if (!admin) return null;
  return (
    <ActionGroup.Provider value={trigger}>
      <Button
        ref={trigger}
        popoverTarget={id}
        size="icon-sm"
        variant="ghost"
        aria-label={label}
      >
        <Ellipsis />
      </Button>
      <div
        id={id}
        popover="auto"
        role="group"
        aria-label={label}
        className="fixed inset-auto m-0 rounded-md border bg-popover p-1 text-popover-foreground shadow-md open:grid open:gap-1"
        style={{
          positionArea: "bottom span-left",
          justifySelf: "end",
          positionTryFallbacks: "flip-block, flip-inline",
        }}
      >
        {children}
      </div>
    </ActionGroup.Provider>
  );
}
type Kind = "actor" | "persona" | "key";
export type Field = {
  name: string;
  label: string;
  type?: string;
  value?: string | null;
  options?: readonly string[];
  choices?: { value: string; label: string }[];
  suggestions?: string[];
  picker?: Kind;
  selectedLabel?: string;
  whenChecked?: string;
  required?: boolean;
};
const input =
  "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-base";
function Picker({
  field,
  id,
  invalid,
}: {
  field: Field;
  id: string;
  invalid: boolean;
}) {
  const [query, search] = useState(""),
    [selected, select] = useState(field.value ?? ""),
    [label, setLabel] = useState(field.selectedLabel ?? field.value ?? ""),
    [rows, setRows] = useState<{ id: string; label: string }[]>([]),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const found =
          field.picker === "actor"
            ? (await listActors({ q: query, limit: 30 })).map((a) => ({
                id: a.id,
                label: a.name,
              }))
            : field.picker === "persona"
              ? (await listPersonas({ q: query, limit: 30 })).map((p) => ({
                  id: p.id,
                  label: p.handle + " · " + p.platform,
                }))
              : (
                  await listPgpKeys({
                    fingerprint: query || undefined,
                    limit: 30,
                  })
                ).map((k) => ({ id: k.id, label: k.fingerprint }));
        if (active) {
          setRows(found);
          setError("");
        }
      } catch {
        if (active) setError("Could not load choices.");
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, field.picker]);
  return (
    <>
      <input
        className={input}
        aria-label={"Search " + field.label}
        placeholder={
          field.picker === "key"
            ? "Search fingerprint or 16-digit key ID"
            : "Search"
        }
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <select
        className={input}
        id={id}
        aria-invalid={invalid}
        aria-describedby={invalid ? id + "-error" : undefined}
        name={field.name}
        required={field.required}
        value={selected}
        onChange={(e) => {
          select(e.target.value);
          setLabel(e.target.selectedOptions[0].text);
        }}
      >
        <option value="">
          {field.picker === "actor" ? "Unattributed" : "Select…"}
        </option>
        {selected && !rows.some((r) => r.id === selected) && (
          <option value={selected}>{label}</option>
        )}
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      </select>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
function Control({
  f,
  id,
  invalid,
}: {
  f: Field;
  id: string;
  invalid: boolean;
}) {
  const [value, setValue] = useState(f.type === "chips" ? "" : (f.value ?? "")),
    [chips, setChips] = useState<string[]>(
      f.type === "chips" ? JSON.parse(f.value ?? "[]") : [],
    ),
    [metadata, setMetadata] = useState<[string, string][]>(() =>
      f.type === "metadata"
        ? Object.entries(JSON.parse(f.value ?? "{}")).map(([k, v]) => [
            k,
            typeof v === "string" ? v : JSON.stringify(v),
          ])
        : [],
    );
  const props = {
    "aria-invalid": invalid,
    "aria-describedby": invalid ? id + "-error" : undefined,
    className: input,
    id,
    name: f.name,
    required: f.required,
  };
  if (f.picker) return <Picker field={f} id={id} invalid={invalid} />;
  if (f.choices)
    return (
      <select {...props} defaultValue={value}>
        <option value="">Select…</option>
        {f.choices.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  if (f.options)
    return (
      <select {...props} defaultValue={value}>
        {f.options.map((o) => (
          <option key={o} value={o}>
            {o.replaceAll("_", " ")}
          </option>
        ))}
      </select>
    );
  if (f.type === "metadata")
    return (
      <>
        <input
          type="hidden"
          name={f.name}
          value={JSON.stringify(Object.fromEntries(metadata))}
        />
        {metadata.map((row, i) => (
          <div className="flex gap-1" key={i}>
            {row.map((v, j) => (
              <input
                key={j}
                className={input}
                aria-label={j ? "Value" : "Metadata key"}
                ref={(el) => {
                  if (el && !j)
                    el.setCustomValidity(
                      metadata.slice(0, i).some(([k]) => k === v)
                        ? "Choose a unique metadata key."
                        : "",
                    );
                }}
                aria-invalid={
                  !j && metadata.slice(0, i).some(([k]) => k === v)
                }
                value={v}
                onChange={(e) =>
                  setMetadata(
                    metadata.map((r, n) =>
                      n !== i
                        ? r
                        : j
                          ? [r[0], e.target.value]
                          : [e.target.value, r[1]],
                    ),
                  )
                }
              />
            ))}
            {metadata.slice(0, i).some(([k]) => k === row[0]) && (
              <span role="alert">Choose a unique metadata key.</span>
            )}
            <Button
              type="button"
              aria-label="Remove metadata row"
              onClick={() => setMetadata(metadata.filter((_, n) => n !== i))}
            >
              ×
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          onClick={() => setMetadata([...metadata, ["", ""]])}
        >
          Add metadata row
        </Button>
      </>
    );
  if (f.type === "chips")
    return (
      <>
        <input
          type="hidden"
          name={f.name}
          value={JSON.stringify([
            ...chips, ...(value ? [value] : []),
          ])}
        />
        <div className="flex flex-wrap gap-1">
          {chips.map((c, i) => (
            <Button
              type="button"
              variant="secondary"
              key={i}
              aria-label={"Remove " + c}
              onClick={() => setChips(chips.filter((_, n) => n !== i))}
            >
              {c} ×
            </Button>
          ))}
        </div>
        <textarea
          rows={1}
          id={id}
          className={input}
          value={value}
          placeholder="Type an alias and press Enter"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (value) setChips([...chips, value]);
              setValue("");
            }
          }}
        />
      </>
    );
  if (f.type === "checkbox")
    return (
      <input
        {...props}
        className="size-5"
        type="checkbox"
        defaultChecked={f.value === "true"}
      />
    );
  if (f.type === "textarea" || ["excerpt", "name", "platform", "handle", "fingerprint"].includes(f.name))
    return (
      <>
        <textarea
          {...props}
          rows={["name", "platform", "handle", "fingerprint"].includes(f.name) ? 1 : 3}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {f.name === "fingerprint" && <output className="break-all font-mono">{normalizeFingerprint(value)}</output>}
        {!!f.suggestions?.length && <select aria-label="Choose existing platform" className={input} value="" onChange={e => setValue(e.target.value)}><option value="">Choose existing platform…</option>{f.suggestions.map(s => <option key={s}>{s}</option>)}</select>}
        {f.name === "excerpt" && (
          <small>{[...value].length} / 500 characters</small>
        )}
      </>
    );
  return (
    <>
      <input
        {...props}
        list={f.suggestions ? id + "-choices" : undefined}
        type={f.type === "url" ? "text" : f.type ?? "text"}
        step={f.type === "datetime-local" ? "any" : undefined}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {f.suggestions && (
        <datalist id={id + "-choices"}>
          {f.suggestions.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </datalist>
      )}

    </>
  );
}
export function Editor({
  title,
  description,
  fields = [],
  save,
  conflict,
  back,
  from,
  children,
  onOpen,
  editing = false,
  reviewCurrent,
  destructive = false,
}: {
  title: string;
  description: string;
  fields?: Field[];
  save: (data: FormData, modified: Set<string>) => Promise<unknown>;
  conflict?: string;
  back?: string;
  from?: string;
  children?: ReactNode;
  onOpen?: () => void;
  editing?: boolean;
  reviewCurrent?: () => Promise<Record<string, string>>;
  destructive?: boolean;
}) {
  const group = useContext(ActionGroup);
  const initialData = useRef<FormData>(new FormData());
  const openedSave = useRef(save);
  const capture = useCallback((form: HTMLFormElement | null) => {
    if (form) initialData.current = new FormData(form);
  }, []);
  const admin = useAdmin(),
    router = useRouter(),
    path = usePathname(),
    opener = useRef<HTMLButtonElement>(null),
    nextFocus = useRef<HTMLElement | null>(null),
    uid = useId(),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [checked, setChecked] = useState<Record<string, boolean>>({}),
    [review, setReview] = useState<Record<string, string>>(),
    [stale, setStale] = useState(false),
    [errors, setErrors] = useState<Record<string, string>>({});
  if (!admin) return null;
  return (
    <>
      <Button
        ref={opener}
        className={
          group
            ? "w-full justify-start " + (destructive ? "text-destructive" : "")
            : undefined
        }
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          opener.current?.closest<HTMLElement>("[popover]")?.hidePopover();
          setErrors({});
          setChecked(
            Object.fromEntries(
              fields
                .filter((f) => f.type === "checkbox")
                .map((f) => [f.name, f.value === "true"]),
            ),
          );
          setReview(undefined);
          setStale(false);
          nextFocus.current = null;
          openedSave.current = save;
          onOpen?.();
          setOpen(true);
        }}
      >
        {title}
      </Button>
      <ResponsiveDialog
        fullHeight={!destructive || fields.length > 0}
        restoreFocus={() =>
          (nextFocus.current ?? group?.current ?? opener.current)?.focus()
        }
        open={open}
        onOpenChange={(v) => {
          if (!busy) setOpen(v);
        }}
        title={title}
        description={description}
      >
        <form
          noValidate={editing}
          ref={capture}
          className="space-y-4"
          onChange={(e) => {
            const target = e.target;
            if (
              target instanceof HTMLInputElement &&
              target.type === "checkbox"
            )
              setChecked((prev) => ({
                ...prev,
                [target.name]: target.checked,
              }));
          }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            setErrors({});
            const data = new FormData(e.currentTarget);
            try {
              const origin = group?.current ?? opener.current;
              const section = origin?.closest("section");
              const nextRow =
                origin?.closest("tr, article")?.nextElementSibling;
              const fallback =
                nextRow?.querySelector<HTMLElement>(
                  "button[popovertarget], a[href]",
                ) ??
                section?.querySelector<HTMLElement>("h2") ??
                document.querySelector<HTMLElement>("main h1");
              const modified = new Set([...initialData.current.keys(), ...data.keys()]
                .filter(key => {
                  const value = data.get(key);
                  if (value instanceof File) return value.name !== "";
                  return initialData.current.get(key) !== value;
                }));
              if (editing && !modified.size) { setOpen(false); return; }
              if (editing) {
                for (const control of e.currentTarget.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea")) {
                  const field = control.closest<HTMLElement>("[data-field]")?.dataset.field;
                  if (field && modified.has(field) && !control.reportValidity()) return;
                }
              }
              await openedSave.current(data, modified);
              if (destructive && fallback) {
                if (/^H[1-6]$/.test(fallback.tagName)) fallback.tabIndex = -1;
                nextFocus.current = fallback;
              }
              setOpen(false);
              toast.success(title + " · saved");
              if (
                back &&
                (from
                  ? path.toLowerCase() === from.toLowerCase()
                  : path.startsWith(back + "/"))
              )
                router.replace(back);
              router.refresh();
            } catch (err) {
              if (err instanceof z.ZodError)
                setErrors(
                  Object.fromEntries(
                    err.issues.map((i) => [
                      String(i.path[0] ?? conflict ?? "_"),
                      i.path[0] === "fingerprint"
                        ? "Enter 40 or 64 hexadecimal digits (0–9 and A–F)."
                        : i.message,
                    ]),
                  ),
                );
              else {
                const field =
                  err instanceof ApiError &&
                  "field" in err &&
                  typeof err.field === "string"
                    ? err.field
                    : err instanceof ApiError &&
                        err.code !== "stale_write" &&
                        err.status === 409 &&
                        conflict
                      ? conflict
                      : "_";
                const stale =
                  err instanceof ApiError && err.code === "stale_write";
                if (stale) { setStale(true); setReview(undefined); router.refresh(); }
                setErrors({
                  [field]: stale
                    ? "This record changed after you opened the editor. Your draft is still here."
                    : err instanceof Error
                      ? err.message
                      : "Request failed.",
                });
              }
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            {fields
              .filter((f) => !f.whenChecked || checked[f.whenChecked])
              .map((f) => (
                <div key={f.name} data-field={f.name} className="grid gap-1">
                  <label htmlFor={uid + f.name} className="text-sm font-medium">
                    {f.label}
                  </label>
                  <Control f={f} id={uid + f.name} invalid={!!errors[f.name]} />
                  {errors[f.name] && (
                    <span
                      role="alert"
                      id={uid + f.name + "-error"}
                      className="text-destructive"
                    >
                      {errors[f.name]}
                    </span>
                  )}
                </div>
              ))}
            {children}
          </fieldset>
          {Object.entries(errors)
            .filter(([key]) => !fields.some((f) => f.name === key))
            .map(([k, msg]) => (
              <p key={k} role="alert" className="text-destructive">
                {msg}
              </p>
            ))}
          {stale && reviewCurrent && <Button type="button" variant="outline" disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              setReview(await reviewCurrent());
              setStale(false);
              setErrors({});
            } catch (error) {
              setErrors({_: error instanceof Error ? error.message : "Could not load current values."});
            } finally { setBusy(false); }
          }}>Review current values</Button>}
          {review && <section aria-label="Current values">
            <h3>Current values</h3>
            <dl>{Object.entries(review).map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{value || "Empty"}</dd></div>)}</dl>
          </section>}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={busy}
              variant={destructive ? "destructive" : "default"}
            >
              {busy ? "Saving…" : destructive ? title : "Save"}
            </Button>
          </div>
        </form>
      </ResponsiveDialog>
    </>
  );
}
export function values(data: FormData) {
  return Object.fromEntries(
    [...data].map(([key, v]) => [key, v === "" && !["summary", "notes", "armored_key", "excerpt"].includes(key) ? null : v]),
  );
}
