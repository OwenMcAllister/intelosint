import Link from "next/link";
import { Archive, CircleAlert, UserRound } from "lucide-react";
import { createElement, type ReactNode } from "react";
import type { Actor, Persona, Motivation, LinkType } from "@/app/types/api";
import {
  displayHandle,
  formatDate,
  groupFingerprint,
  platformIcon,
  platformLabel,
} from "@/app/lib/format";
import { Badge } from "./ui/badge";
import { Avatar, AvatarImage, AvatarFallback } from "./ui/avatar";
import { Skeleton } from "./ui/skeleton";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableCell,
  TableRow,
} from "./ui/table";
import { CopyButton } from "./controls";
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b pb-5">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions}
    </header>
  );
}
export function FilterSummary({
  count,
  noun,
  reset,
}: {
  count: number;
  noun: string;
  reset?: string;
}) {
  return (
    <div
      className="flex items-center gap-4 text-sm text-muted-foreground"
      aria-live="polite"
    >
      <span>
        {count} matching {noun}
        {count === 1 ? "" : "s"}
      </span>
      {reset && (
        <Link className="underline" href={reset}>
          Clear filters
        </Link>
      )}
    </div>
  );
}
export function EmptyState({
  level = 1,
  title,
  description,
  action,
}: {
  level?: 1 | 2;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <section className="flex min-h-56 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-6 text-center">
      <Archive
        aria-hidden
        className="mb-2 size-8 rounded-lg border bg-muted p-1.5"
      />
      <Heading className="text-sm font-semibold">{title}</Heading>
      <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
      {action}
    </section>
  );
}
export function ErrorState({
  message,
  action,
}: {
  message: string;
  action?: ReactNode;
}) {
  return (
    <section
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-lg border p-4 text-sm"
    >
      <CircleAlert className="size-4 text-destructive" />
      {message}
      {action}
    </section>
  );
}
export function MotivationBadge({ value }: { value: Motivation }) {
  const tones = {
    unknown: "text-muted-foreground",
    other: "text-muted-foreground",
    financial: "text-emerald-800 dark:text-emerald-300",
    espionage: "text-indigo-800 dark:text-indigo-300",
    hacktivism: "text-amber-800 dark:text-amber-300",
  };
  return (
    <Badge variant="outline" className={`capitalize ${tones[value]}`}>
      {value}
    </Badge>
  );
}
export function LinkTypeBadge({ value }: { value: LinkType }) {
  return (
    <Badge variant="secondary" className="font-mono text-[10px] uppercase">
      {value.replaceAll("_", " ")}
    </Badge>
  );
}
export function PlatformIcon({ platform }: { platform: string }) {
  return createElement(platformIcon(platform), {
    "aria-hidden": true,
    className: "size-3.5 shrink-0",
  });
}
export function PlatformBadge({ platform }: { platform: string }) {
  return (
    <Badge variant="outline">
      <PlatformIcon platform={platform} />
      {platformLabel(platform)}
    </Badge>
  );
}
export function Handle({ value }: { value: string }) {
  return (
    <span className="font-mono wrap-anywhere">
      {displayHandle(value) || "—"}
    </span>
  );
}
export function PersonaChip({
  persona,
}: {
  persona: Pick<Persona, "id" | "handle" | "platform">;
}) {
  return (
    <Link
      className="inline-flex w-max max-w-[24ch] items-center gap-1.5 rounded border px-2 py-1 text-xs hover:bg-accent"
      href={`/personas/${persona.id}`}
    >
      <PlatformIcon platform={persona.platform} />
      <Handle value={persona.handle} />
    </Link>
  );
}
export function ActorChip({ actor }: { actor: Pick<Actor, "id" | "name"> }) {
  return (
    <Link
      className="inline-flex max-w-full items-center gap-1.5 rounded border px-2 py-1 text-xs hover:bg-accent"
      href={`/actors/${actor.id}`}
    >
      <UserRound className="size-3 shrink-0" />
      <span className="wrap-anywhere">{actor.name}</span>
    </Link>
  );
}
export function Fingerprint({ value }: { value: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-2">
      <code className="text-xs wrap-anywhere">
        {groupFingerprint(value) || "—"}
      </code>
      {value && <CopyButton value={value} />}
    </span>
  );
}
export function DateText({ value }: { value?: string | null }) {
  return (
    <time
      className="font-mono text-xs"
      dateTime={formatDate(value) === "—" ? undefined : (value ?? undefined)}
    >
      {formatDate(value)}
    </time>
  );
}
export function TimeHover({ value }: { value?: string | null }) {
  return formatDate(value) === "—" ? (
    <DateText value={value} />
  ) : (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="underline decoration-dotted underline-offset-4"
        >
          <DateText value={value} />
        </button>
      </TooltipTrigger>
      <TooltipContent>{value}</TooltipContent>
    </Tooltip>
  );
}
export function UserAvatar({
  username,
  src,
}: {
  username: string;
  src?: string | null;
}) {
  return (
    <Avatar className="size-7 rounded-lg">
      <AvatarImage alt="" src={src ?? undefined} />
      <AvatarFallback className="rounded-lg font-mono text-xs">
        {username.slice(0, 2).toUpperCase() || "?"}
      </AvatarFallback>
    </Avatar>
  );
}
export function PageSkeleton() {
  return (
    <div
      aria-label="Loading records"
      role="status"
      className="space-y-4 p-4 sm:p-6"
    >
      <Skeleton className="h-7 w-40" />
      {[1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  empty,
}: {
  rows: T[];
  columns: { label: string; cell: (row: T) => ReactNode }[];
  rowKey: (row: T) => string;
  empty: ReactNode;
}) {
  return rows.length ? (
    <div className="max-w-full overflow-hidden rounded-lg border">
      <Table scrollHint>
        <TableHeader>
          <TableRow>
            {columns.map((c) => (
              <TableHead key={c.label}>{c.label}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={rowKey(row)}>
              {columns.map((c) => (
                <TableCell
                  key={c.label}
                  className="max-w-80 whitespace-normal wrap-anywhere"
                >
                  {c.cell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  ) : (
    empty
  );
}
