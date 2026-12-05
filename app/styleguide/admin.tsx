import { getCurrentProfile } from "../lib/session";
import { createClient } from "../lib/supabase/server";
import { listActors } from "../lib/db/actors";
import { AdminProvider } from "../components/admin/form";
import {
  ActorAdminMenu,
  NewActorButton,
  LinkEditor,
} from "../components/admin/entities";
export async function AdminExamples({ query }: { query?: string }) {
  const profile = await getCurrentProfile();
  if (!profile?.is_admin) return null;
  const actors = query
    ? await listActors(await createClient(), { q: query, limit: 10 })
    : [];
  return (
    <AdminProvider isAdmin>
      <section className="grid gap-3 p-4">
        <h2>Actor and map controls</h2>
        <div className="flex gap-2">
          <NewActorButton />
          <LinkEditor />
        </div>
        <form>
          <label>
            Find an actor to edit{" "}
            <input
              className="rounded border p-2"
              name="actor"
              defaultValue={query}
            />
          </label>
          <button>Find actor</button>
        </form>
        {actors.map((a) => (
          <div className="flex flex-wrap gap-2" key={a.id}>
            {a.name}
            <ActorAdminMenu actor={a} />
          </div>
        ))}
      </section>
    </AdminProvider>
  );
}
