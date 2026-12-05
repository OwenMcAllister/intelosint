"use client";
import { useState } from "react";
import { ResponsiveDialog } from "../controls";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

export function NoteDialog({
  actorName,
  note,
  pending,
  onClose,
  onSave,
}: {
  actorName: string;
  note: string;
  pending: boolean;
  onClose: () => void;
  onSave: (note: string) => Promise<void>;
}) {
  const [baseline] = useState(note);
  const [draft, setDraft] = useState(baseline);
  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title={"Note for " + actorName}
      description="Only you can see this note."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft === baseline) onClose();
          else void onSave(draft);
        }}
      >
        <label className="grid gap-2 text-sm">
          Private note
          <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} />
        </label>
        <Button disabled={pending}>{pending ? "Saving…" : "Save note"}</Button>
      </form>
    </ResponsiveDialog>
  );
}
