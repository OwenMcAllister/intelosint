import { z } from "zod";
import { requireUser } from "@/app/lib/api/auth";
import { handle } from "@/app/lib/api/errors";
import { parseBody, usernameSchema } from "@/app/lib/api/validate";
import { getProfile, updateUsername } from "@/app/lib/db/profiles";

export function GET() {
  return handle(async () => {
    const { client, user } = await requireUser();
    return Response.json(await getProfile(client, user.id));
  });
}
export function PATCH(request: Request) {
  return handle(async () => {
    const { client, user } = await requireUser();
    const { username } = await parseBody(
      request,
      z.strictObject({ username: usernameSchema }),
    );
    return Response.json(await updateUsername(client, user.id, username));
  });
}
