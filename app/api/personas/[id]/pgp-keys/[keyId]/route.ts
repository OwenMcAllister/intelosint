import { requireAdmin } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parseUuid } from "@/app/lib/api/validate";
import { detachPgpKey } from "@/app/lib/db/pgp-keys";

export function DELETE(
  request: Request,
  context: RouteContext<"/api/personas/[id]/pgp-keys/[keyId]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    const keyId = parseUuid(params.keyId);
    await detachPgpKey(client, id, keyId);
    return new Response(null, { status: 204 });
  });
}
