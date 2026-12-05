import { requireUser } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parseUuid, parseBody } from "@/app/lib/api/validate";
import { upsertWatchlist, deleteWatchlist } from "@/app/lib/db/watchlist";
import * as input from "@/app/api/dataset-input";

export function PUT(
  request: Request,
  context: RouteContext<"/api/watchlist/[actorId]">,
) {
  return handle(async () => {
    const { client, user } = await requireUser();
    const params = await context.params;
    const actorId = parseUuid(params.actorId);
    return Response.json(
      await upsertWatchlist(
        client,
        user.id,
        actorId,
        await parseBody(request, input.watchEdit),
      ),
      { status: 200 },
    );
  });
}

export function DELETE(
  request: Request,
  context: RouteContext<"/api/watchlist/[actorId]">,
) {
  return handle(async () => {
    const { client, user } = await requireUser();
    const params = await context.params;
    const actorId = parseUuid(params.actorId);
    await deleteWatchlist(client, user.id, actorId);
    return new Response(null, { status: 204 });
  });
}
