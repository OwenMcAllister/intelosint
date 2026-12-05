"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Upload } from "lucide-react";
import { Avatar, AvatarImage, AvatarFallback } from "../ui/avatar";
import { Button } from "../ui/button";
import { removeAvatar, uploadAvatar } from "@/app/lib/api-client/me";
import type { Profile } from "@/app/types/api";

const accepted = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export function Picture({ profile }: { profile: Profile }) {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  function pick(next?: File) {
    if (!next || busy) return;
    if (!accepted.includes(next.type) || next.size > 4194304) {
      setError("Choose a PNG, JPEG, WebP or GIF up to 4 MiB.");
      setFile(null);
      setPreview("");
      return;
    }
    setError("");
    setFile(next);
    setPreview(URL.createObjectURL(next));
  }
  function save(remove: boolean) {
    start(async () => {
      try {
        if (remove) await removeAvatar();
        else if (file) await uploadAvatar(file);
        setError("");
        setFile(null);
        setPreview("");
        router.refresh();
        toast.success(remove ? "Picture removed." : "Picture saved.");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not update picture.");
      }
    });
  }
  return (
    <div className="space-y-4">
      <div
        className="flex flex-wrap items-center gap-4 rounded-md border border-dashed p-4"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          pick(e.dataTransfer.files[0]);
        }}
      >
        <Avatar className="size-16 rounded-md">
          <AvatarImage
            className="object-cover"
            src={preview || profile.avatar_url || undefined}
            alt="Profile picture"
          />
          <AvatarFallback className="rounded-md font-mono">
            {profile.username.slice(0, 2).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <div className="space-y-2">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <Upload />
            {profile.avatar_url ? "Choose replacement" : "Choose picture"}
          </Button>
          <p className="text-xs text-muted-foreground">Or drop an image here</p>
        </div>
      </div>
      <input
        hidden
        ref={input}
        aria-label="Picture file"
        type="file"
        accept={accepted.join(",")}
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <p className="text-sm text-muted-foreground">
        PNG, JPEG, WebP or GIF · Up to 4 MiB
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {file && (
          <Button disabled={busy} onClick={() => save(false)}>
            Upload picture
          </Button>
        )}
        {file && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setFile(null);
              setPreview("");
              setError("");
            }}
          >
            Discard
          </Button>
        )}
        {profile.avatar_url && (
          <Button variant="outline" disabled={busy} onClick={() => save(true)}>
            Remove picture
          </Button>
        )}
        {busy && <span role="status">Updating…</span>}
      </div>
    </div>
  );
}
