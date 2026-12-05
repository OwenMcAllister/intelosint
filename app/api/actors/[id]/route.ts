import { requireAdmin, requireUser } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parseUuid, parseBody } from "@/app/lib/api/validate";
import { getActor, updateActor, deleteActor } from "@/app/lib/db/actors";
import * as input from "@/app/api/dataset-input";

export function GET(
  request: Request,
  context: RouteContext<"/api/actors/[id]">,
) {
  return handle(async () => {
    const { client } = await requireUser();
    const params = await context.params;
    const id = parseUuid(params.id);
    return Response.json(await getActor(client, id), { status: 200 });
  });
}

export function PATCH(
  request: Request,
  context: RouteContext<"/api/actors/[id]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    return Response.json(
      await updateActor(client, id, await parseBody(request, input.actorEdit)),
      { status: 200 },
    );
  });
}

export function DELETE(
  request: Request,
  context: RouteContext<"/api/actors/[id]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    await deleteActor(client, id);
    return new Response(null, { status: 204 });
  });
}
