import { MessageRow } from "@/app/components/dashboard/activity";
import { RowActions } from "@/app/components/admin/form";
import {
  PersonaEditor,
  AvatarAdminMenu,
  DeletePersonaButton,
  AttachKeyButton,
  DetachKeyButton,
  LinkEditor,
  LinkAdminMenu,
  NewMessageButton,
  DeleteMessageButton,
} from "@/app/components/admin/entities";
import { countPersonaMessages } from "@/app/lib/db/messages";
import { listPlatforms } from "@/app/lib/db/dashboard";
import { getCurrentProfile } from "@/app/lib/session";
import { io } from "next/cache";
import Link from "next/link";
import {
  PageHeader,
  PlatformBadge,
  ActorChip,
  PersonaChip,
  DateText,
  EmptyState,
  UserAvatar,
  LinkTypeBadge,
} from "@/app/components/records";
import { Button } from "@/app/components/ui/button";
import { Pagination } from "@/app/components/controls";
import {
  field,
  paging,
  control,
  Source,
  Section,
  Citations,
  detail,
} from "@/app/components/personas/record-layout";
import { getPersona } from "@/app/lib/db/personas";
import { listMessages } from "@/app/lib/db/messages";
import {
  actorNames,
  relatedPersonas,
  matchingPictures,
} from "@/app/lib/db/persona-evidence";
import { displayHandle, groupFingerprint } from "@/app/lib/format";
import { createClient } from "@/app/lib/supabase/server";
export const metadata = { title: "Persona record" };
export default async function Page({
  params,
  searchParams,
}: PageProps<"/personas/[id]">) {
  await io();
  const [{ id }, filters, client] = await Promise.all([
    params,
    searchParams,
    createClient(),
  ]);
  const { limit, offset } = paging(filters),
    signed = field(filters, "signed");
  const p = await detail(id, () => getPersona(client, id));
  const otherId = (l: (typeof p.links)[number]) =>
    l.source_persona_id === p.id ? l.target_persona_id : l.source_persona_id;
  const admin = (await getCurrentProfile())?.is_admin;
  const [actors, related, pictures, messages, platforms, count] =
    await Promise.all([
      actorNames(client, [p.actor_id]),
      relatedPersonas(client, p.links.map(otherId)),
      matchingPictures(client, id, p.avatar_sha256),
      listMessages(client, id, {
        limit: limit + 1,
        offset,
        signed:
          signed === "true" ? true : signed === "false" ? false : undefined,
      }),
      admin ? listPlatforms(client) : [],
      countPersonaMessages(client, id),
    ]);
  const actor = actors.get(p.actor_id ?? ""),
    alias = p.platform === "Official-record alias";
  return (
    <>
      <PageHeader
        title={displayHandle(p.handle)}
        description={<PlatformBadge platform={p.platform} />}
        actions={
          admin && (
            <div className="flex flex-wrap gap-2">
              <PersonaEditor
                persona={p}
                platforms={platforms.map((r) => r.platform)}
                actorName={actors.get(p.actor_id ?? "")?.name}
              />
              <RowActions label="Persona actions">
                <AvatarAdminMenu persona={p} />
                <DeletePersonaButton
                  persona={p}
                  keyCount={p.pgp_keys.length}
                  linkCount={p.links.length}
                  messageCount={count}
                />
              </RowActions>
            </div>
          )
        }
      />
      <Section title={alias ? "Alias attribution" : "Persona overview"}>
        <div className="space-y-3 p-4">
          {p.avatar_url && (
            <UserAvatar username={p.handle} src={p.avatar_url} />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span>{alias ? "Official-record alias for" : "Attributed to"}</span>
            {actor ? <ActorChip actor={actor} /> : <span>Unattributed</span>}
          </div>
          {p.notes && (
            <div className="space-y-1">
              <Citations text={p.notes} />
            </div>
          )}
          <Source url={p.profile_url} />
          {(p.first_seen || p.last_seen) && (
            <p>
              First seen <DateText value={p.first_seen} /> · Last seen{" "}
              <DateText value={p.last_seen} />
            </p>
          )}
        </div>
      </Section>
      {!!pictures.length && (
        <Section title="Same picture as">
          <div className="flex flex-wrap gap-2 p-4">
            {pictures.map((r) => (
              <PersonaChip key={r.id} persona={r} />
            ))}
          </div>
        </Section>
      )}
      <Section title="PGP keys" actions={<AttachKeyButton personaId={id} />}>
        {!p.pgp_keys.length && (
          <p className="px-4 py-2 text-muted-foreground">None recorded</p>
        )}
        {p.pgp_keys.map((k) => (
          <div key={k.pgp_key_id} className="space-y-1 p-4">
            <Link
              className="font-mono underline"
              href={"/pgp-keys/" + k.pgp_key_id}
            >
              {groupFingerprint(k.fingerprint)}
            </Link>
            <p>{k.proof.replaceAll("_", " ")}</p>
            <Source url={k.proof_url} />
            <RowActions label="Key actions">
              <DetachKeyButton
                personaId={id}
                keyId={k.pgp_key_id}
                fingerprint={k.fingerprint}
              />
            </RowActions>
          </div>
        ))}
      </Section>

      <Section
        title="Links to other personas"
        actions={<LinkEditor personaId={id} />}
      >
        {!p.links.length && (
          <p className="px-4 py-2 text-muted-foreground">None recorded</p>
        )}
        {p.links.map((l) => {
          const other = related.get(otherId(l));
          return (
            <article className="space-y-2 p-4" key={l.id}>
              <div className="flex flex-wrap items-center gap-2">
                <LinkTypeBadge value={l.link_type} />
                {other && (
                  <>
                    <PersonaChip persona={other} />
                    <PlatformBadge platform={other.platform} />
                  </>
                )}
              </div>
              <p className="max-w-[80ch] whitespace-pre-wrap">{l.rationale}</p>
              <Source url={l.evidence_url} />
              <RowActions label="Link actions">
                <LinkAdminMenu link={l} />
              </RowActions>
            </article>
          );
        })}
      </Section>

      <Section title="Messages" actions={<NewMessageButton personaId={id} />}>
        {count > 0 && (
          <form className="flex flex-wrap gap-2 p-4" key={signed}>
            <select
              name="signed"
              aria-label="Signature"
              className={control}
              defaultValue={signed}
            >
              <option value="">All messages</option>
              <option value="true">Signed</option>
              <option value="false">Unsigned</option>
            </select>
            <Button>Filter messages</Button>
          </form>
        )}
        {messages.length ? (
          messages.slice(0, limit).map((m) => (
            <article key={m.id} className="px-4">
              <MessageRow
                row={{ ...m, persona: p }}
                actions={
                  <RowActions label="Message actions">
                    <NewMessageButton personaId={id} message={m} />
                    <DeleteMessageButton message={m} />
                  </RowActions>
                }
              />
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-xs">
                {Object.entries(m.metadata ?? {}).map(([k, v]) => (
                  <div className="contents" key={k}>
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd>{typeof v === "string" ? v : JSON.stringify(v)}</dd>
                  </div>
                ))}
              </dl>
            </article>
          ))
        ) : count ? (
          <EmptyState level={2} title="No messages match this filter" />
        ) : (
          <p className="px-4 py-2 text-muted-foreground">
            No messages recorded.
          </p>
        )}
        {(offset > 0 || messages.length > limit) && (
          <div className="p-3">
            <Pagination
              {...{ limit, offset }}
              hasMore={messages.length > limit}
            />
          </div>
        )}
      </Section>
    </>
  );
}
