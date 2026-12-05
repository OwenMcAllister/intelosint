"use client";
import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from "./ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "./ui/alert-dialog";
export function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Clipboard unavailable");
    }
  }
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-label="Copy to clipboard"
      onClick={copy}
    >
      {copied ? <Check /> : <Copy />}
    </Button>
  );
}
type ModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
};
export function ResponsiveDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  fullHeight = false,
  restoreFocus,
}: ModalProps & {
  children: ReactNode;
  fullHeight?: boolean;
  restoreFocus?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={
          restoreFocus
            ? (event) => {
                event.preventDefault();
                restoreFocus();
              }
            : undefined
        }
        className={
          "max-h-[90dvh] overflow-y-auto max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-0 " +
          (fullHeight
            ? "max-sm:h-dvh max-sm:max-h-dvh max-sm:content-start max-sm:rounded-none"
            : "")
        }
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {description}
          </DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  onConfirm,
  label = "Confirm",
}: ModalProps & { onConfirm: () => Promise<void> | void; label?: string }) {
  const [pending, setPending] = useState(false);
  async function confirm() {
    setPending(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch {
      toast.error("Action failed. Try again.");
    } finally {
      setPending(false);
    }
  }
  return (
    <AlertDialog open={open} onOpenChange={pending ? undefined : onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" disabled={pending} onClick={confirm}>
            {pending ? "Working…" : label}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
export function Pagination({
  limit,
  offset,
  hasMore,
}: {
  limit: number;
  offset: number;
  hasMore: boolean;
}) {
  const path = usePathname(),
    params = useSearchParams();
  if (!offset && !hasMore) return null;
  function href(next: number) {
    const p = new URLSearchParams(params.toString());
    p.set("limit", String(limit));
    p.set("offset", String(next));
    return path + "?" + p;
  }
  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-end gap-3 text-xs"
    >
      <span className="font-mono">Page {Math.floor(offset / limit) + 1}</span>
      {[
        ["Previous", Math.max(0, offset - limit), offset > 0],
        ["Next", offset + limit, hasMore],
      ].map(([label, next, enabled]) =>
        enabled ? (
          <Button key={String(label)} variant="outline" size="sm" asChild>
            <Link href={href(Number(next))}>{label}</Link>
          </Button>
        ) : (
          <Button key={String(label)} variant="outline" size="sm" disabled>
            {label}
          </Button>
        ),
      )}
    </nav>
  );
}
