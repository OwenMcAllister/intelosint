"use client";
import { WatchButton, WatchState } from "../components/watchlist/watch-button";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import * as R from "@/app/components/records";
import {
  ConfirmDialog,
  ResponsiveDialog,
  Pagination,
} from "@/app/components/controls";
import {
  fixtureActor as actor,
  fixturePersona as persona,
  fixtureKey as key,
  fixtureResults,
} from "@/app/lib/fixtures";
import { CommandPalette } from "@/app/components/command-palette";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "@/app/components/ui/card";
import { Button } from "@/app/components/ui/button";
import { Badge } from "@/app/components/ui/badge";
import { Input } from "@/app/components/ui/input";
import { Textarea } from "@/app/components/ui/textarea";
import { Switch } from "@/app/components/ui/switch";
import { Checkbox } from "@/app/components/ui/checkbox";
import { Label } from "@/app/components/ui/label";
import { Separator } from "@/app/components/ui/separator";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/app/components/ui/select";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@/app/components/ui/tabs";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/app/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/app/components/ui/dropdown-menu";
import {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormMessage,
} from "@/app/components/ui/form";
import { ScrollArea } from "@/app/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/app/components/ui/sheet";
const previewWatchActions = {
  onAdd: async () => {},
  onUpdateNote: async () => {},
  onRemove: async () => {},
};
export function Styleguide() {
  const offset = Number(useSearchParams().get("offset")) || 0;
  const [modal, setModal] = useState(""),
    form = useForm({ defaultValues: { query: "" } });
  const close = (open: boolean) => {
    if (!open) setModal("");
  };
  return (
    <>
      <R.PageHeader
        title="Styleguide"
        description="Workspace components and synthetic reference records."
      />
      <Tabs defaultValue="records">
        <TabsList>
          <TabsTrigger value="records">Records</TabsTrigger>
          <TabsTrigger value="controls">Controls</TabsTrigger>
          <TabsTrigger value="states">States</TabsTrigger>
        </TabsList>
        <TabsContent value="records" className="mt-4 space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Actor record</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <R.ActorChip actor={actor} />
                <p className="text-sm text-muted-foreground">
                  {actor.summary ?? "No summary recorded."}
                </p>
                <div className="flex flex-wrap gap-1">
                  {actor.aliases.map((alias) => (
                    <Badge variant="outline" key={alias}>
                      {alias}
                    </Badge>
                  ))}
                </div>
                <Separator />
                <div className="flex flex-wrap gap-2">
                  {(
                    ["unknown", "financial", "espionage", "hacktivism"] as const
                  ).map((value) => (
                    <R.MotivationBadge key={value} value={value} />
                  ))}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Persona evidence</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <R.PersonaChip persona={persona} />
                <div className="flex flex-wrap gap-2">
                  {[
                    "Official-record alias",
                    "Website",
                    "X",
                    "YouTube",
                    "Telegram",
                    "LinkedIn",
                    "Mastodon",
                    "Bluesky",
                    "Instagram",
                    "GitHub",
                    "TikTok",
                    "Facebook",
                  ].map((platform) => (
                    <R.PlatformBadge key={platform} platform={platform} />
                  ))}
                </div>
                <Separator />
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      "shared_pgp_key",
                      "signed_message",
                      "profile_cross_link",
                      "shared_onion_service",
                      "other",
                    ] as const
                  ).map((value) => (
                    <R.LinkTypeBadge value={value} key={value} />
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
          <R.DataTable
            rows={[
              persona,
              {
                ...persona,
                id: "long",
                handle: "alias:" + "Observatory".repeat(12),
              },
            ]}
            columns={[
              { label: "Handle", cell: (r) => <R.Handle value={r.handle} /> },
              {
                label: "Last seen",
                cell: (r) => <R.DateText value={r.last_seen} />,
              },
              {
                label: "Recorded",
                cell: (r) => <R.TimeHover value={r.created_at} />,
              },
            ]}
            rowKey={(r) => r.id}
            empty="No records"
          />
          <Pagination limit={25} offset={offset} hasMore={offset < 25} />
          <Card>
            <CardHeader>
              <CardTitle>PGP fingerprint</CardTitle>
            </CardHeader>
            <CardContent>
              <R.Fingerprint value={key.fingerprint} />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="controls" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Watchlist</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-3">
              <WatchButton
                {...previewWatchActions}
                actorId={actor.id}
                actorName={actor.name}
                onWatchlist={false}
              />
              <WatchButton
                {...previewWatchActions}
                actorId={actor.id}
                actorName={actor.name}
                onWatchlist
                note="Review new messages"
                size="sm"
              />
              <WatchState onWatchlist />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Inputs</CardTitle>
            </CardHeader>
            <CardContent className="grid max-w-lg gap-4">
              <Form {...form}>
                <FormField
                  control={form.control}
                  name="query"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Search query</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </Form>
              <Label htmlFor="note">Private note</Label>
              <Textarea id="note" />
              <Select defaultValue="unknown">
                <SelectTrigger aria-label="Motivation">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unknown">Unknown</SelectItem>
                  <SelectItem value="financial">Financial</SelectItem>
                </SelectContent>
              </Select>
              <Label>
                <Checkbox defaultChecked /> Include aliases
              </Label>
              <Label>
                <Switch /> Watch changes
              </Label>
              <Input
                disabled
                aria-label="Unavailable field"
                placeholder="Unavailable"
              />
            </CardContent>
          </Card>
          <div className="flex flex-wrap gap-2">
            {(
              [
                "default",
                "outline",
                "secondary",
                "ghost",
                "link",
                "destructive",
              ] as const
            ).map((v) => (
              <Button
                key={v}
                variant={v}
                onClick={() => toast.success("Action completed")}
              >
                {v}
              </Button>
            ))}
            <Button disabled>Pending</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {["Dialog", "Confirm", "Sheet", "Palette"].map((v) => (
              <Button variant="outline" key={v} onClick={() => setModal(v)}>
                {v}
              </Button>
            ))}
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline">Popover</Button>
              </PopoverTrigger>
              <PopoverContent>Additional record details</PopoverContent>
            </Popover>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">Menu</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem
                  onSelect={() => toast.success("Record saved")}
                >
                  Save record
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </TabsContent>
        <TabsContent value="states" className="mt-4 space-y-4">
          <R.EmptyState
            title="No linked personas"
            description="Linked records will appear here."
          />
          <R.ErrorState message="The record could not be loaded." />
          <R.PageSkeleton />
        </TabsContent>
      </Tabs>
      <ResponsiveDialog
        open={modal === "Dialog"}
        onOpenChange={close}
        title="Record details"
        description="Aliases in this record"
      >
        <ScrollArea className="h-32">
          {actor.aliases.map((a) => (
            <p key={a}>{a}</p>
          ))}
        </ScrollArea>
      </ResponsiveDialog>
      <ConfirmDialog
        open={modal === "Confirm"}
        onOpenChange={close}
        title="Remove record?"
        description="This removes the synthetic record from this example."
        onConfirm={() => {
          toast.success("Confirmed");
        }}
      />
      <Sheet open={modal === "Sheet"} onOpenChange={close}>
        <SheetContent className="p-6">
          <SheetTitle>Record details</SheetTitle>
          <SheetDescription>
            Evidence attached to this persona.
          </SheetDescription>
        </SheetContent>
      </Sheet>
      {modal === "Palette" && (
        <CommandPalette
          open
          onOpenChange={close}
          search={async () => fixtureResults}
        />
      )}
    </>
  );
}
