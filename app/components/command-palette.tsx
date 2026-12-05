"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { SearchResults } from "../types/api";
import { groups as resultGroups, Highlight } from "./search/results";
import type { Transport } from "../lib/api-client/fetcher";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import {
  Command,
  CommandInput,
  CommandList,
  CommandGroup,
  CommandItem,
} from "./ui/command";
export function CommandPalette({
  open,
  onOpenChange,
  search,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  search: (q: string, send?: Transport) => Promise<SearchResults>;
}) {
  const router = useRouter(),
    [query, setQuery] = useState(""),
    [response, setResponse] = useState<{
      query: string;
      data?: SearchResults;
      error?: boolean;
    } | null>(null);
  const q = query.trim();
  useEffect(() => {
    if (!open || q.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      search(q, (path, init) =>
        fetch(path, { ...init, signal: controller.signal }),
      )
        .then((data) => {
          if (!controller.signal.aborted) setResponse({ query: q, data });
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setResponse({ query: q, error: true });
        });
    }, 180);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, q, search]);
  const result = response?.query === q ? response : null;
  const groups = result?.data ? resultGroups(result.data, q) : [];
  const status =
    q.length < 2
      ? "Enter at least two characters."
      : !result
        ? "Searching…"
        : result.error
          ? "Search is unavailable. Try again."
          : groups.every((g) => !g.rows.length)
            ? "No matching records."
            : "";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[14dvh] translate-y-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Search records</DialogTitle>
        <DialogDescription className="sr-only">
          Search actors, personas and PGP keys.
        </DialogDescription>
        <Command shouldFilter={false}>
          <CommandInput
            className="pr-10"
            placeholder="Search records…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            {status ? (
              <p
                role="status"
                className="p-6 text-center text-sm text-muted-foreground"
              >
                {status}
              </p>
            ) : (
              groups.map(
                (g) =>
                  g.rows.length > 0 && (
                    <CommandGroup
                      key={g.title}
                      heading={g.title + " · " + g.rows.length}
                    >
                      {g.rows.map(({ label, path, context }) => (
                        <CommandItem
                          key={path}
                          value={path}
                          onSelect={() => {
                            onOpenChange(false);
                            router.push(path);
                          }}
                        >
                          <Highlight value={label} q={q} />
                          <span className="ml-auto text-xs text-muted-foreground">
                            <Highlight value={context} q={q} />
                          </span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  ),
              )
            )}
            {q.length >= 2 && (
              <CommandItem
                value="full-search"
                onSelect={() => {
                  onOpenChange(false);
                  router.push("/search?q=" + encodeURIComponent(q));
                }}
              >
                View full search results
              </CommandItem>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
