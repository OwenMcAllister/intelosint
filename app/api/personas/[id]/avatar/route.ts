import { requireAdmin } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parseUuid } from "@/app/lib/api/validate";
import { changePersonaAvatar } from "@/app/lib/db/avatars";
import * as input from "@/app/api/dataset-input";

export function PUT(
  request: Request,
  context: RouteContext<"/api/personas/[id]/avatar">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    return Response.json(
      await changePersonaAvatar(
        client,
        id,
        ...(await input.avatarForm(request)),
      ),
      { status: 200 },
    );
  });
}

export function DELETE(
  request: Request,
  context: RouteContext<"/api/personas/[id]/avatar">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    await changePersonaAvatar(client, id, null);
    return new Response(null, { status: 204 });
  });
}
