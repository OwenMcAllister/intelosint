import { RowActions } from "@/app/components/admin/form";
import { getCurrentProfile } from "@/app/lib/session";
import {
  DeleteKeyButton,
  ArmorEditor,
  DetachKeyButton,
} from "@/app/components/admin/entities";
import { io } from "next/cache";
import {
  PageHeader,
  PersonaChip,
  Fingerprint,
  DateText,
  EmptyState,
} from "@/app/components/records";
import { CopyButton } from "@/app/components/controls";
import {
  Source,
  Section,
  detail,
} from "@/app/components/personas/record-layout";
import { getPgpKey, keyUsage } from "@/app/lib/db/pgp-keys";
import { keyProofs } from "@/app/lib/db/persona-evidence";
import { createClient } from "@/app/lib/supabase/server";
export const metadata = { title: "Public key record" };
export default async function Page({ params }: PageProps<"/pgp-keys/[id]">) {
  await io();
  const [{ id }, client] = await Promise.all([params, createClient()]);
  const [key, proofs] = await Promise.all([
    detail(id, () => getPgpKey(client, id)),
    detail(id, () => keyProofs(client, id)),
  ]);
  const usage = (await getCurrentProfile())?.is_admin
    ? (await keyUsage(client, [id])).get(id)
    : undefined;
  return (
    <>
      <PageHeader
        title={"Public key · " + key.fingerprint.slice(-16)}
        description={
          <>
            Recorded <DateText value={key.created_at} />
          </>
        }
        actions={
          usage && (
            <>
              <ArmorEditor pgpKey={key} />
              <DeleteKeyButton pgpKey={key} {...usage} />
            </>
          )
        }
      />
      <Section title="Fingerprint">
        <div className="p-4">
          <Fingerprint value={key.fingerprint} />
        </div>
      </Section>
      <Section
        title={
          proofs.length > 1
            ? "Shared by " + proofs.length + " personas"
            : "Associated personas"
        }
      >
        {proofs.length ? (
          proofs.map((p) => (
            <div
              key={p.personas.id}
              className="flex flex-wrap items-center gap-3 p-4"
            >
              <PersonaChip persona={p.personas} />
              <span>{p.proof.replaceAll("_", " ")}</span>
              <Source url={p.proof_url} />
              <RowActions label="Key actions">
                <DetachKeyButton
                  personaId={p.personas.id}
                  keyId={id}
                  fingerprint={key.fingerprint}
                />
              </RowActions>
            </div>
          ))
        ) : (
          <EmptyState level={2} title="No recorded persona attachments" />
        )}
      </Section>
      {key.armored_key && (
        <details className="rounded-lg border p-4">
          <summary className="cursor-pointer font-medium">
            Armored public key
          </summary>
          <div className="my-3 flex items-center gap-3">
            <CopyButton value={key.armored_key} />
            <a
              className="text-sm underline"
              download={key.fingerprint + ".asc"}
              href={
                "data:application/pgp-keys;charset=utf-8," +
                encodeURIComponent(key.armored_key)
              }
            >
              Download .asc
            </a>
          </div>
          <pre className="overflow-auto rounded bg-muted p-3 text-xs">
            {key.armored_key}
          </pre>
        </details>
      )}
    </>
  );
}
