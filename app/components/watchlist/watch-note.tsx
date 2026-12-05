"use client";
import { mutateActor } from "./mutations";
import { useCardEditor } from "./watch-card";
import { dismissWatchUndo } from "./watch-toast";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, LockKeyhole } from "lucide-react";
import { toast } from "sonner";
import { upsertWatchlist } from "@/app/lib/api-client/watchlist";
import { ApiError } from "@/app/lib/api-client/fetcher";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

export function WatchNote({
  actorId,
  note,
}: {
  actorId: string;
  note: string | null;
}) {
  const [editing, setEditing] = useCardEditor()!;
  const [wasEditing, setWasEditing] = useState(false);
  const [baseline, setBaseline] = useState(note ?? "");
  const [draft, setDraft] = useState(baseline);
  if (editing !== wasEditing) {
    setWasEditing(editing);
    if (editing) { setBaseline(note ?? ""); setDraft(note ?? ""); }
  }
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="space-y-2 border-t bg-muted/25 px-4 py-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 text-muted-foreground">
          <LockKeyhole size={14} />
          Private note
        </span>
        {!editing && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft(note ?? "");
              setEditing(true);
            }}
          >
            <Pencil />
            {note ? "Edit note" : "Add note"}
          </Button>
        )}
      </div>
      {editing ? (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft === baseline) { setEditing(false); return; }
            start(async () => {
              try {
                dismissWatchUndo(actorId);
                await mutateActor(actorId, () =>
                  upsertWatchlist(actorId, { note: draft || null, only_if_exists: true }),
                );
                router.refresh();
                setEditing(false);
                toast.success("Note saved.");
              } catch (error) {
                if (error instanceof ApiError && error.status === 404) {
                  router.refresh();
                  toast.error("This actor was removed from your watchlist.");
                  return;
                }
                toast.error("Could not save your note. Try again.");
              }
            });
          }}
        >
          <Textarea
            aria-label="Private note"
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="flex gap-2">
            <Button size="sm" disabled={pending}>
              Save note
            </Button>
            <Button
              size="sm"
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                setDraft(note ?? "");
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        note && <p className="max-w-[80ch] whitespace-pre-wrap wrap-anywhere">{note}</p>
      )}
    </div>
  );
}
