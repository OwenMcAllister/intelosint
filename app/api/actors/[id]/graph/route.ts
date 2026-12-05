import { requireUser } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parseUuid } from "@/app/lib/api/validate";
import { getActorGraph } from "@/app/lib/db/graph";

export function GET(
  request: Request,
  context: RouteContext<"/api/actors/[id]/graph">,
) {
  return handle(async () => {
    const { client } = await requireUser();
    const params = await context.params;
    const id = parseUuid(params.id);
    return Response.json(await getActorGraph(client, id), { status: 200 });
  });
}
