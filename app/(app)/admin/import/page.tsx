import { requireAdminPage } from "@/app/lib/session";
import { PageHeader } from "@/app/components/records";
import { Importer } from "@/app/components/admin/import/importer";
export const metadata = { title: "Bulk import" };
export default async function Page() {
  await requireAdminPage();
  return (
    <>
      <PageHeader
        title="Bulk import"
        description="Check a local file against the dataset before creating records."
      />
      <Importer />
      <details className="rounded-lg border p-4">
        <summary className="cursor-pointer font-medium">
          Import file format
        </summary>
        <p className="mt-3 text-sm">
          Supply one JSON object with optional arrays named actors, personas,
          pgp_keys, persona_keys, links and messages. A persona’s actor is an
          exact actor name. Use platform and handle objects for persona,
          persona_a and persona_b. Attachments use fingerprint and proof.
          Messages use posted_at with a timezone and optionally
          signing_fingerprint. See the example for every section.
        </p>
        <p className="mt-2 text-sm">
          Actors-only CSV accepts a name header and optional aliases
          (semicolon-separated), summary and motivation. Maximum 2 MiB and 500
          rows per section.
        </p>
      </details>
    </>
  );
}
