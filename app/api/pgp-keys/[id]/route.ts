import { requireAdmin, requireUser } from "@/app/lib/api/auth";
import { ApiError, handle } from "@/app/lib/api/errors";
import { parseBody, parseUuid } from "@/app/lib/api/validate";
import { getPgpKey, deletePgpKey } from "@/app/lib/db/pgp-keys";

export function GET(
  request: Request,
  context: RouteContext<"/api/pgp-keys/[id]">,
) {
  return handle(async () => {
    const { client } = await requireUser();
    const params = await context.params;
    const id = parseUuid(params.id);
    return Response.json(await getPgpKey(client, id), { status: 200 });
  });
}

export function DELETE(
  request: Request,
  context: RouteContext<"/api/pgp-keys/[id]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    await deletePgpKey(client, id);
    return new Response(null, { status: 204 });
  });
}

import { keyEdit } from "@/app/api/dataset-input";
import { read } from "@/app/lib/db/common";
export function PATCH(
  request: Request,
  context: RouteContext<"/api/pgp-keys/[id]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const id = parseUuid((await context.params).id);
    const { armored_key, expected_armored_key } = await parseBody(request, keyEdit);
    const result = await client.rpc("edit_pgp_keys", {
      record_id: id,
      patch: { armored_key },
      prior: expected_armored_key === undefined ? {} : { armored_key: expected_armored_key },
    }).maybeSingle();
    if (!result.error && !result.data && expected_armored_key !== undefined) {
      read(await client.from("pgp_keys").select("id").eq("id", id).single());
      throw new ApiError(409, "stale_write", "The armored key changed after you opened the editor.");
    }
    return Response.json(read(result));
  });
}
