import { requireAdmin, requireUser } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parseUuid, parseBody } from "@/app/lib/api/validate";
import {
  getPersona,
  updatePersona,
  deletePersona,
} from "@/app/lib/db/personas";
import * as input from "@/app/api/dataset-input";

export function GET(
  request: Request,
  context: RouteContext<"/api/personas/[id]">,
) {
  return handle(async () => {
    const { client } = await requireUser();
    const params = await context.params;
    const id = parseUuid(params.id);
    return Response.json(await getPersona(client, id), { status: 200 });
  });
}

export function PATCH(
  request: Request,
  context: RouteContext<"/api/personas/[id]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    return Response.json(
      await updatePersona(
        client,
        id,
        input.personaInput(await parseBody(request, input.personaEdit)),
      ),
      { status: 200 },
    );
  });
}

export function DELETE(
  request: Request,
  context: RouteContext<"/api/personas/[id]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    await deletePersona(client, id);
    return new Response(null, { status: 204 });
  });
}
