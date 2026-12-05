import { requireAdmin } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parseUuid, parseBody } from "@/app/lib/api/validate";
import { attachPgpKey } from "@/app/lib/db/pgp-keys";
import * as input from "@/app/api/dataset-input";

export function POST(
  request: Request,
  context: RouteContext<"/api/personas/[id]/pgp-keys">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    return Response.json(
      await attachPgpKey(
        client,
        id,
        await parseBody(request, input.attachment),
      ),
      { status: 201 },
    );
  });
}
