import { requireAdmin, requireUser } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parsePagination } from "@/app/lib/api/pagination";
import { parseQuery, parseBody } from "@/app/lib/api/validate";
import { listPgpKeys, createPgpKey } from "@/app/lib/db/pgp-keys";
import * as input from "@/app/api/dataset-input";

export function GET(request: Request) {
  return handle(async () => {
    const { client } = await requireUser();
    const paramsQuery = new URL(request.url).searchParams;
    return Response.json(
      await listPgpKeys(client, {
        ...parsePagination(paramsQuery),
        ...parseQuery(paramsQuery, input.keyFilter),
      }),
      { status: 200 },
    );
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const { client } = await requireAdmin();
    return Response.json(
      await createPgpKey(client, await parseBody(request, input.key)),
      { status: 201 },
    );
  });
}
