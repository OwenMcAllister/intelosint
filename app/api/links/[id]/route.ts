import { requireAdmin } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parseUuid, parseBody } from "@/app/lib/api/validate";
import { updateLink, deleteLink } from "@/app/lib/db/links";
import * as input from "@/app/api/dataset-input";

export function PATCH(
  request: Request,
  context: RouteContext<"/api/links/[id]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    return Response.json(
      await updateLink(
        client,
        id,
        await parseBody(request, input.linkPatch),
      ),
      { status: 200 },
    );
  });
}

export function DELETE(
  request: Request,
  context: RouteContext<"/api/links/[id]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    await deleteLink(client, id);
    return new Response(null, { status: 204 });
  });
}
