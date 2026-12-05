import Link from "next/link";
import { requireAdminPage } from "@/app/lib/session";
import { createClient } from "@/app/lib/supabase/server";
import {
  NewActorButton,
  NewPgpKeyButton,
  PersonaEditor,
} from "@/app/components/admin/entities";
import { getDatasetCounts, listPlatforms } from "@/app/lib/db/dashboard";
import { PageHeader } from "@/app/components/records";
import { Button } from "@/app/components/ui/button";
export const metadata = { title: "Administration" };
export default async function Page() {
  await requireAdminPage();
  const client = await createClient();
  const [counts, platforms] = await Promise.all([
    getDatasetCounts(client),
    listPlatforms(client),
  ]);
  return (
    <>
      <PageHeader
        title="Administration"
        description="Manage the shared research dataset."
        actions={
          <Button asChild>
            <Link href="/admin/import">Bulk import</Link>
          </Button>
        }
      />
      <section>
        <h2 className="mb-3 text-lg font-semibold">Dataset overview</h2>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Object.entries(counts).map(([k, v]) => (
            <div key={k} className="rounded-lg border bg-card p-4">
              <dt className="text-sm text-muted-foreground">
                {k === "pgp_keys"
                  ? "PGP keys"
                  : k[0].toUpperCase() + k.slice(1)}
              </dt>
              <dd className="mt-2 font-mono text-2xl">{v.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section>
        <h2 className="mb-3 text-lg font-semibold">Create records</h2>
        <div className="flex flex-wrap gap-2">
          <NewActorButton />
          <PersonaEditor platforms={platforms.map((row) => row.platform)} />
          <NewPgpKeyButton />
        </div>
      </section>
      <section className="rounded-lg border p-5">
        <h2 className="font-semibold">Administrator access</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          A Supabase project administrator grants access by setting{" "}
          <code>profiles.is_admin</code> to true for the member’s profile.
        </p>
      </section>
    </>
  );
}
