import { requireUser } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parsePagination } from "@/app/lib/api/pagination";
import { listWatchlist } from "@/app/lib/db/watchlist";

export function GET(request: Request) {
  return handle(async () => {
    const { client, user } = await requireUser();
    const paramsQuery = new URL(request.url).searchParams;
    return Response.json(
      await listWatchlist(client, user.id, parsePagination(paramsQuery)),
      { status: 200 },
    );
  });
}
