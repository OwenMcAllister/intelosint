import { requireAdmin } from "@/app/lib/api/auth";
import { ApiError, handle } from "@/app/lib/api/errors";
import { parseBody, parseUuid } from "@/app/lib/api/validate";
import { deleteMessage } from "@/app/lib/db/messages";

export function DELETE(
  request: Request,
  context: RouteContext<"/api/messages/[id]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    await deleteMessage(client, id);
    return new Response(null, { status: 204 });
  });
}

import { messageEdit } from "@/app/api/dataset-input";
import { read } from "@/app/lib/db/common";
export function PATCH(
  request: Request,
  context: RouteContext<"/api/messages/[id]">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const id = parseUuid((await context.params).id);
    const { expected, ...values } = await parseBody(request, messageEdit);
    const result = await client.rpc("edit_messages", {
      record_id: id,
      patch: values,
      prior: expected ?? {},
    }).maybeSingle();
    if (!result.error && !result.data && expected) {
      read(await client.from("messages").select("id").eq("id", id).single());
      throw new ApiError(409, "stale_write", "A message field you edited changed after you opened the editor.");
    }
    return Response.json(read(result));
  });
}
