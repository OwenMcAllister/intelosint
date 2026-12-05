import { getCurrentProfile } from "@/app/lib/session";
import {
  NewPgpKeyButton,
  DeleteKeyButton,
} from "@/app/components/admin/entities";
import { io } from "next/cache";
import Link from "next/link";
import {
  PageHeader,
  DateText,
  EmptyState,
  DataTable,
} from "@/app/components/records";
import { DirectoryFilters } from "@/app/components/directory-filters";
import { Pagination } from "@/app/components/controls";
import {
  field,
  paging,
  control,
} from "@/app/components/personas/record-layout";
import { listPgpKeys, keyUsage } from "@/app/lib/db/pgp-keys";
import { groupFingerprint } from "@/app/lib/format";
import { createClient } from "@/app/lib/supabase/server";
export const metadata = { title: "PGP keys" };
export default async function Page({ searchParams }: PageProps<"/pgp-keys">) {
  await io();
  const [params, client] = await Promise.all([searchParams, createClient()]);
  const { limit, offset } = paging(params),
    fingerprint = field(params, "fingerprint");
  const rows = await listPgpKeys(client, {
    limit: limit + 1,
    offset,
    fingerprint: fingerprint || undefined,
  });
  const usage = (await getCurrentProfile())?.is_admin
    ? await keyUsage(
        client,
        rows.slice(0, limit).map((k) => k.id),
      )
    : null;
  return (
    <>
      <PageHeader
        title="PGP keys"
        description="Inspect public keys and the evidence connecting them to personas."
        actions={<NewPgpKeyButton />}
      />
      <DirectoryFilters>
        <input
          className={control + " grow sm:max-w-md"}
          name="fingerprint"
          aria-label="Fingerprint"
          placeholder="Full fingerprint or 16-character key ID"
          defaultValue={fingerprint}
        />
        {(fingerprint || offset > 0) && (
          <Link className="text-sm underline" href="/pgp-keys">
            Clear filters
          </Link>
        )}
      </DirectoryFilters>
      <DataTable
        rows={rows.slice(0, limit)}
        rowKey={(k) => k.id}
        empty={
          <EmptyState
            level={2}
            title="No matching keys"
            description="Enter the full fingerprint or its last 16 hexadecimal characters."
          />
        }
        columns={[
          {
            label: "Fingerprint",
            cell: (k) => (
              <Link
                className="font-mono underline underline-offset-4"
                href={"/pgp-keys/" + k.id}
              >
                {groupFingerprint(k.fingerprint)}
              </Link>
            ),
          },
          { label: "Recorded", cell: (k) => <DateText value={k.created_at} /> },
          ...(usage
            ? [
                {
                  label: "Actions",
                  cell: (k: (typeof rows)[number]) => {
                    const counts = usage?.get(k.id);
                    return counts && <DeleteKeyButton pgpKey={k} {...counts} />;
                  },
                },
              ]
            : []),
        ]}
      />
      <Pagination {...{ limit, offset }} hasMore={rows.length > limit} />
    </>
  );
}
