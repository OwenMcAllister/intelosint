"use client";
import { useState, useRef } from "react";
import { Editor, values, type Field } from "./form";
import { Constants } from "@/app/types/database";
import type { Actor, Persona, PgpKey, Link, Message } from "@/app/types/api";
import * as schema from "@/app/lib/dataset-input";
import * as actors from "@/app/lib/api-client/actors";
import * as personas from "@/app/lib/api-client/personas";
import * as keys from "@/app/lib/api-client/pgp-keys";
import * as links from "@/app/lib/api-client/links";
import * as messages from "@/app/lib/api-client/messages";
function edited<T extends object>(body: T, modified: Set<string>): Partial<T> {
  return Object.fromEntries(Object.entries(body).filter(([key]) => modified.has(key))) as Partial<T>;
}
function withExpected<T extends object>(patch: T, previous: object) {
  const values = previous as Record<string, unknown>;
  return { ...patch, expected: Object.fromEntries(Object.keys(patch).map(key => [key, values[key]])) };
}
const enums = Constants.public.Enums;
function ActorEditor({ actor: initial }: { actor?: Actor }) {
  const [saved, setSaved] = useState<Actor>();
  const baseline = useRef(initial);
  const version = useRef(initial?.updated_at);
  const actor =
    saved && initial && saved.updated_at > initial.updated_at ? saved : initial;
  return (
    <Editor
      editing={!!actor}
      title={actor ? "Edit actor" : "New actor"}
      description={actor?.name ?? "Create an actor record."}
      conflict="name"
      onOpen={() => {
        baseline.current = actor;
        version.current = actor?.updated_at;
      }}
      reviewCurrent={actor && (async () => {
        const current = await actors.getActor(actor.id);
        version.current = current.updated_at;
        return {Name: current.name, Aliases: current.aliases.join(", "), Summary: current.summary ?? "", Motivation: current.motivation};
      })}
      fields={[
        { name: "name", label: "Name", value: actor?.name, required: true },
        {
          name: "aliases",
          label: "Aliases",
          type: "chips",
          value: JSON.stringify(actor?.aliases ?? []),
        },
        {
          name: "summary",
          label: "Summary",
          type: "textarea",
          value: actor?.summary,
        },
        {
          name: "motivation",
          label: "Motivation",
          options: enums.actor_motivation,
          value: actor?.motivation ?? "unknown",
        },
      ]}
      save={(data, modified) => {
        const input = {
          ...values(data),
          aliases: JSON.parse(String(data.get("aliases"))),
        };
        if (!modified.size && baseline.current) return Promise.resolve();
        return baseline.current
          ? actors.updateActor(baseline.current.id, {
              ...schema.actor.partial().parse(edited(input, modified)),
              expected_updated_at: version.current,
            }).then(setSaved)
          : actors.createActor(schema.actor.parse(input));
      }}
    />
  );
}
export function NewActorButton() {
  return <ActorEditor />;
}
export function ActorAdminMenu({ actor }: { actor: Actor }) {
  return (
    <>
      <ActorEditor actor={actor} />
      <Editor
        title="Delete actor"
        description={
          actor.name +
          " will be deleted. " +
          actor.persona_count +
          " personas will become unattributed. All watchlist entries for this actor will be removed."
        }
        destructive
        back="/actors"
        save={() => actors.deleteActor(actor.id)}
      />
    </>
  );
}
export function PersonaEditor({
  persona: p,
  platforms = [],
  actorName,
  actorId,
}: {
  persona?: Persona;
  platforms?: string[];
  actorName?: string;
  actorId?: string;
}) {
  return (
    <Editor
      editing={!!p}
      title={p ? "Edit persona" : "New persona"}
      description={
        p?.handle ?? "Record a platform identity and its attribution."
      }
      conflict="handle"
      fields={[
        {
          name: "platform",
          label: "Platform",
          value: p?.platform,
          required: true,
          suggestions: platforms,
        },
        { name: "handle", label: "Handle", value: p?.handle, required: true },
        {
          name: "actor_id",
          label: "Attributed actor",
          picker: "actor",
          value: p ? p.actor_id : actorId,
          selectedLabel: actorName,
        },
        {
          name: "profile_url",
          label: "Profile URL",
          type: "url",
          value: p?.profile_url,
        },
        {
          name: "first_seen",
          label: "First seen",
          type: "date",
          value: p?.first_seen,
        },
        {
          name: "last_seen",
          label: "Last seen",
          type: "date",
          value: p?.last_seen,
        },
        { name: "avatar_source_url", label: "Image source URL", type: "url", value: p?.avatar_source_url },
        { name: "notes", label: "Notes", type: "textarea", value: p?.notes },
      ]}
      save={(data, modified) => {
        if (p && !modified.size) return Promise.resolve();
        const input = values(data);
        return p
          ? personas.updatePersona(p.id, withExpected(schema.persona.partial().parse(edited(input, modified)), p))
          : personas.createPersona(schema.personaCreate.parse(input));
      }}
    />
  );
}
export function DeletePersonaButton({
  persona: p,
  linkCount,
  keyCount,
  messageCount,
}: {
  persona: Persona;
  linkCount: number;
  keyCount: number;
  messageCount: number;
}) {
  return (
    <Editor
      title="Delete persona"
      description={
        p.handle +
        " will be deleted with " +
        linkCount +
        " links, " +
        keyCount +
        " key attachments and " +
        messageCount +
        " messages." +
        (p.avatar_url ? " Its avatar will be removed." : "")
      }
      destructive
      from={"/personas/" + p.id}
      back={p.actor_id ? "/actors/" + p.actor_id : "/personas"}
      save={() => personas.deletePersona(p.id)}
    />
  );
}
export function NewPgpKeyButton() {
  return (
    <Editor
      title="New PGP key"
      description="Enter a 40- or 64-digit fingerprint."
      conflict="fingerprint"
      fields={[
        { name: "fingerprint", label: "Fingerprint", required: true },
        { name: "armored_key", label: "Armored public key", type: "textarea" },
      ]}
      save={(d) => keys.createPgpKey(schema.key.parse(values(d)))}
    />
  );
}
export function ArmorEditor({ pgpKey }: { pgpKey: PgpKey }) {
  return (
    <Editor
      editing
      title={pgpKey.armored_key ? "Replace armored key" : "Add armored key"}
      description={pgpKey.fingerprint}
      fields={[
        {
          name: "armored_key",
          label: "Armored public key",
          type: "textarea",
          value: pgpKey.armored_key,
        },
      ]}
      save={(data, modified) =>
        !modified.has("armored_key") ? Promise.resolve() : keys.updatePgpKey(pgpKey.id, {
          expected_armored_key: pgpKey.armored_key,
          armored_key: schema.key.shape.armored_key.parse(data.get("armored_key")) ?? null,
        })
      }
    />
  );
}
export function DeleteKeyButton({
  pgpKey,
  count,
  messageCount,
}: {
  pgpKey: PgpKey;
  count: number;
  messageCount: number;
}) {
  return (
    <Editor
      title="Delete key"
      description={
        pgpKey.fingerprint +
        " will be deleted, removing " +
        count +
        " persona attachments. " +
        messageCount +
        " messages will lose their signing-key reference."
      }
      destructive
      back="/pgp-keys"
      save={() => keys.deletePgpKey(pgpKey.id)}
    />
  );
}
export function AttachKeyButton({ personaId }: { personaId: string }) {
  return (
    <Editor
      title="Attach key"
      description="Record the evidence connecting this key to the persona."
      conflict="pgp_key_id"
      fields={[
        {
          name: "pgp_key_id",
          label: "Public key",
          picker: "key",
          required: true,
        },
        { name: "proof", label: "Proof type", options: enums.key_proof },
        { name: "proof_url", label: "Proof URL", type: "url" },
      ]}
      save={(d) =>
        keys.attachPgpKey(personaId, schema.attachment.parse(values(d)))
      }
    />
  );
}
export function DetachKeyButton({
  personaId,
  keyId,
  fingerprint,
}: {
  personaId: string;
  keyId: string;
  fingerprint: string;
}) {
  return (
    <Editor
      title="Detach key"
      destructive
      description={
        "Remove this persona’s one attachment to " +
        fingerprint +
        " and its proof."
      }
      save={() => keys.detachPgpKey(personaId, keyId)}
    />
  );
}
export function LinkEditor({
  personaId,
  link,
  title,
  sources,
}: {
  title?: string;
  sources?: { value: string; label: string }[];
  personaId?: string;
  link?: Link;
}) {
  const fields: Field[] = [];
  if (!link) {
    if (!personaId)
      fields.push({
        name: "persona_a_id",
        label: "First persona",
        ...(sources
          ? {
              choices: sources,
              value: sources.length === 1 ? sources[0].value : undefined,
            }
          : { picker: "persona" as const }),
        required: true,
      });
    fields.push({
      name: "persona_b_id",
      label: "Other persona",
      picker: "persona",
      required: true,
    });
  }
  fields.push(
    {
      name: "link_type",
      label: "Link type",
      options: enums.link_type,
      value: link?.link_type,
    },
    {
      name: "rationale",
      label: "Rationale",
      type: "textarea",
      value: link?.rationale,
      required: true,
    },
    {
      name: "evidence_url",
      label: "Evidence URL",
      type: "url",
      value: link?.evidence_url,
    },
  );
  return (
    <Editor
      editing={!!link}
      title={title ?? (link ? "Edit link" : "Create link")}
      description="Describe the evidence connecting the two personas."
      fields={fields}
      conflict={link ? "link_type" : "persona_b_id"}
      save={(d, modified) =>
        link && !modified.size ? Promise.resolve() : link
          ? links.updateLink(link.id, withExpected(schema.linkEdit.partial().parse(edited(values(d), modified)), link))
          : links.createLink(
              schema.link.parse({
                ...values(d),
                ...(personaId ? { persona_a_id: personaId } : {}),
              }),
            )
      }
    />
  );
}
export function LinkAdminMenu({ link }: { link: Link }) {
  return (
    <>
      <LinkEditor link={link} />
      <Editor
        title="Delete link"
        destructive
        description={
          "Remove this one relationship and its evidence. Recorded rationale: " +
          link.rationale
        }
        save={() => links.deleteLink(link.id)}
      />
    </>
  );
}
function utcFormInstant(value: string) {
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(value)) return value;
  return value + (value.length === 16 ? ":00Z" : "Z");
}
export function NewMessageButton({
  personaId,
  message,
}: {
  personaId: string;
  message?: Message;
}) {
  const displayed = message && (schema.postingInstant.safeParse(message.posted_at).data ?? message.posted_at);
  return (
    <Editor
      editing={!!message}
      title={message ? "Edit message" : "Add message"}
      description="Record a message and its source."
      fields={[
        {
          name: "posted_at",
          label: "Posted at (UTC)",
          type: "text",
          value: displayed,
          required: true,
        },
        { name: "url", label: "Message URL", type: "url", value: message?.url },
        { name: "excerpt", label: "Excerpt", value: message?.excerpt },
        {
          name: "is_pgp_signed",
          label: "PGP signed",
          type: "checkbox",
          value: String(message?.is_pgp_signed ?? false),
        },
        {
          name: "signing_key_id",
          label: "Signing key",
          picker: "key",
          whenChecked: message ? undefined : "is_pgp_signed",
          value: message?.signing_key_id,
        },
        {
          name: "metadata",
          label: "Metadata",
          type: "metadata",
          value: JSON.stringify(message?.metadata ?? {}),
        },
      ]}
      save={(d, modified) => {
        const metadata = JSON.parse(String(d.get("metadata")));
        for (const [k, v] of Object.entries(message?.metadata ?? {})) {
          if (typeof v !== "string" && metadata[k] === JSON.stringify(v))
            metadata[k] = v;
        }
        const input = {
          ...values(d),
          posted_at: message && !modified.has("posted_at")
            ? message.posted_at
            : utcFormInstant(String(d.get("posted_at"))),
          is_pgp_signed: d.has("is_pgp_signed"),
          signing_key_id: message || d.has("is_pgp_signed")
            ? d.get("signing_key_id") || null
            : null,
          metadata,
        };
        if (!message) return messages.createMessage(personaId, schema.message.parse(input));
        const patch = schema.message.partial().parse(edited(input, modified));
        if (!Object.keys(patch).length) return Promise.resolve();
        return messages.updateMessage(message.id, withExpected(patch, message));
      }}
    />
  );
}
export function DeleteMessageButton({ message }: { message: Message }) {
  return (
    <Editor
      title="Delete message"
      description={
        "Remove the one message posted " +
        message.posted_at +
        ", including its excerpt, source and metadata."
      }
      destructive
      save={() => messages.deleteMessage(message.id)}
    />
  );
}
function AvatarFile() {
  const [filename, setFilename] = useState("");
  return (
    <label className="block rounded-md border border-dashed p-4">
      Drop or choose a PNG, JPEG, GIF or WebP (4 MiB maximum)
      <input
        className="mt-2 block w-full"
        type="file"
        name="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        onChange={(e) => setFilename(e.target.files?.[0]?.name ?? "")}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          e.currentTarget.files = e.dataTransfer.files;
          setFilename(e.dataTransfer.files[0]?.name ?? "");
        }}
      />
      {filename}
    </label>
  );
}
export function AvatarAdminMenu({ persona: p }: { persona: Persona }) {
  return (
    <>
      <Editor
        editing
        title={p.avatar_url ? "Replace avatar" : "Upload avatar"}
        description={p.handle}
        fields={[
          {
            name: "avatar_source_url",
            label: "Image source URL",
            type: "url",
            value: p.avatar_source_url,
          },
        ]}
        save={async (d, modified) => {
          const citation = modified.has("avatar_source_url")
            ? schema.persona.pick({avatar_source_url:true}).parse({avatar_source_url:d.get("avatar_source_url")}).avatar_source_url
            : undefined;
          if (!modified.has("file")) {
            return personas.updatePersona(p.id, withExpected({avatar_source_url:citation}, p));
          }
          const file = d.get("file");
          if (!(file instanceof File) || file.size > 4194304)
            throw Error("Choose an image no larger than 4 MiB.");
          const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer()),
            header = String.fromCharCode(...bytes);
          if (
            !(
              header.startsWith("\x89PNG\r\n\x1a\n") ||
              header.startsWith("\xff\xd8\xff") ||
              /^GIF8[79]a/.test(header) ||
              (header.startsWith("RIFF") && header.slice(8) === "WEBP")
            )
          )
            throw Error("Expected PNG, JPEG, GIF or WebP.");
          return personas.putPersonaAvatar(
            p.id,
            file,
            citation,
          );
        }}
      >
        <AvatarFile />
      </Editor>
      {p.avatar_url && (
        <Editor
          title="Remove avatar"
          description={
            "Remove the stored image and source URL for " + p.handle + "."
          }
          destructive
          save={() => personas.deletePersonaAvatar(p.id)}
        />
      )}
    </>
  );
}
