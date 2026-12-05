import { z } from "zod";
import { requireAdmin } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parseBody } from "@/app/lib/api/validate";
import { actor, key, persona } from "@/app/lib/dataset-input";
import { read } from "@/app/lib/db/common";
import { actorKey, personaKey, pgpKey } from "@/app/lib/import/model";

const keys = z.array(z.discriminatedUnion("kind", [
  actor.pick({ name: true }).extend({ kind: z.literal("actor") }),
  key.pick({ fingerprint: true }).extend({ kind: z.literal("pgp") }),
  persona.pick({ platform: true, handle: true }).extend({ kind: z.literal("persona") }),
])).max(100);

export function POST(request: Request) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const wanted = await parseBody(request, keys);
    const matches = read(await client.rpc("lookup_import_keys", { wanted }));
    return Response.json(matches.map(({ kind, first_value, second_value, id }) => {
      const identity = kind === "actor" ? actorKey(first_value)
        : kind === "pgp" ? pgpKey(first_value)
        : personaKey({ platform: first_value, handle: second_value! });
      return [identity, id];
    }));
  });
}
