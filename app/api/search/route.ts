import { requireUser } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parsePagination } from "@/app/lib/api/pagination";
import { parseQuery } from "@/app/lib/api/validate";
import { searchRecords } from "@/app/lib/db/search";
import * as input from "@/app/api/dataset-input";

export function GET(request: Request) {
  return handle(async () => {
    const { client } = await requireUser();
    const paramsQuery = new URL(request.url).searchParams;
    return Response.json(
      await searchRecords(
        client,
        parseQuery(paramsQuery, input.searchFilter).q,
        parsePagination(paramsQuery),
      ),
      { status: 200 },
    );
  });
}
