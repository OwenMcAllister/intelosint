import { requireAdmin, requireUser } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parsePagination } from "@/app/lib/api/pagination";
import { parseUuid, parseQuery, parseBody } from "@/app/lib/api/validate";
import { listMessages, createMessage } from "@/app/lib/db/messages";
import { z } from "zod";
import * as input from "@/app/api/dataset-input";

export function GET(
  request: Request,
  context: RouteContext<"/api/personas/[id]/messages">,
) {
  return handle(async () => {
    const { client } = await requireUser();
    const params = await context.params;
    const id = parseUuid(params.id);
    const paramsQuery = new URL(request.url).searchParams;
    return Response.json(
      await listMessages(client, id, {
        ...parsePagination(paramsQuery),
        ...parseQuery(paramsQuery, input.messageFilter),
      }),
      { status: 200 },
    );
  });
}

export function POST(
  request: Request,
  context: RouteContext<"/api/personas/[id]/messages">,
) {
  return handle(async () => {
    const { client } = await requireAdmin();
    const params = await context.params;
    const id = parseUuid(params.id);
    return Response.json(
      await createMessage(
        client,
        id,
        await parseBody(
          request,
          input.message.extend({ import_deduplicate: z.boolean().optional() }),
        ),
      ),
      { status: 201 },
    );
  });
}
