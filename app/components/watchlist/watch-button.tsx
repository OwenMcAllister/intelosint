"use client";
import { ApiError } from "@/app/lib/api-client/fetcher";
import { mutateActor } from "./mutations";
import { useCardEditor } from "./watch-card";
import { dismissWatchUndo, watchUndoId } from "./watch-toast";
import { useRouter } from "next/navigation";
import {
  upsertWatchlist,
  deleteWatchlist,
  listWatchlist,
} from "@/app/lib/api-client/watchlist";
import { useRef, useState } from "react";
import { Bookmark, BookmarkCheck, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { NoteDialog } from "./note-dialog";

type Props = {
  actorId: string;
  actorName: string;
  onWatchlist: boolean;
  note?: string | null;
  size?: "sm" | "default";
  onAdd?: (actorId: string, note?: string) => Promise<unknown>;
  onUpdateNote?: (actorId: string, note: string) => Promise<unknown>;
  onRemove?: (actorId: string) => Promise<unknown>;
};
export function WatchState({ onWatchlist }: { onWatchlist: boolean }) {
  const Icon = onWatchlist ? BookmarkCheck : Bookmark;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Icon size={14} />
      {onWatchlist ? "Watching" : "Not watched"}
    </span>
  );
}
async function existingNote(id: string) {
  for (let offset = 0; ; offset += 100) {
    const items = await listWatchlist({ offset, limit: 100 });
    const item = items.find((row) => row.actor.id === id);
    if (item || items.length < 100) return item?.note ?? "";
  }
}
export function WatchButton(props: Props) {
  return <WatchControl key={props.actorId} {...props} />;
}
function WatchControl({
  actorId,
  actorName,
  onWatchlist,
  note,
  size,
  onAdd,
  onUpdateNote,
  onRemove,
}: Props) {
  const router = useRouter();
  const cardEditor = useCardEditor();
  const live = !onAdd && !onRemove && !onUpdateNote;
  const [watched, setWatched] = useState(onWatchlist);
  const [saved, setSaved] = useState(note ?? "");
  const [serverState, setServerState] = useState({ onWatchlist, note });
  if (serverState.onWatchlist !== onWatchlist || serverState.note !== note) {
    setServerState({ onWatchlist, note });
    setWatched(onWatchlist);
    if (note !== undefined) setSaved(note ?? "");
  }
  const noteKnown = useRef(note !== undefined || !onWatchlist || !live);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const version = useRef(0);
  const lock = useRef(false);
  async function mutate(
    next: boolean,
    nextNote: string,
    edit = false,
    undo = false,
    previous = { watched, note: saved },
  ) {
    if (lock.current) return;
    lock.current = true;
    dismissWatchUndo(actorId);
    const generation = ++version.current;
    setPending(true);
    setWatched(next);
    setSaved(nextNote);
    try {
      await mutateActor(actorId, async () => {
        if (!next && !noteKnown.current) {
          previous.note = await existingNote(actorId);
          noteKnown.current = true;
        }
        if (edit) {
          if (onUpdateNote) await onUpdateNote(actorId, nextNote);
          else await upsertWatchlist(actorId, { note: nextNote || null, only_if_exists: true });
        } else if (next) {
          if (onAdd) await onAdd(actorId, nextNote || undefined);
          else {
            const result = await upsertWatchlist(
              actorId,
              nextNote ? { note: nextNote } : {},
            );
            setSaved(result.note ?? "");
            noteKnown.current = true;
          }
        } else await (onRemove ?? deleteWatchlist)(actorId);
      });
      if (live) router.refresh();
      setOpen(false);
      if (!undo && !edit)
        toast.success(next ? "Watching " + actorName : "Removed " + actorName, {
          id: watchUndoId(actorId),
          action: {
            label: "Undo",
            onClick: () => {
              if (version.current === generation)
                void mutate(previous.watched, previous.note, false, true, {
                  watched: next,
                  note: nextNote,
                });
            },
          },
        });
      if (edit) toast.success("Note saved.");
    } catch (error) {
      if (edit && error instanceof ApiError && error.status === 404) {
        setWatched(false);
        setOpen(false);
        router.refresh();
        toast.error("This actor was removed from your watchlist.");
        return;
      }
      setWatched(previous.watched);
      setSaved(previous.note);
      toast.error("Could not save your watchlist change. Try again.");
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  return (
    <>
      {watched ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button disabled={pending} size={size} variant="outline">
              <BookmarkCheck />
              Watching
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem
              onSelect={async () => {
                if (cardEditor) {
                  cardEditor[1](true);
                  return;
                }
                if (!noteKnown.current) {
                  setPending(true);
                  try {
                    setSaved(await existingNote(actorId));
                    noteKnown.current = true;
                  } catch {
                    toast.error("Could not load your note.");
                    return;
                  } finally {
                    setPending(false);
                  }
                }
                setOpen(true);
              }}
            >
              Edit note
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void mutate(false, "")}>
              Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button
          disabled={pending}
          size={size}
          variant="outline"
          onClick={() => void mutate(true, "")}
        >
          <Bookmark />
          Watch
        </Button>
      )}
      {open && (
        <NoteDialog
          actorName={actorName}
          note={saved}
          pending={pending}
          onClose={() => setOpen(false)}
          onSave={(draft) => mutate(true, draft, true)}
        />
      )}
    </>
  );
}
