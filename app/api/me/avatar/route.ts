import { requireUser } from "@/app/lib/api/auth";
import { ApiError, handle } from "@/app/lib/api/errors";
import { changeAvatar, getProfile } from "@/app/lib/db/profiles";

export function PUT(request: Request) {
  return handle(async () => {
    const { client, user } = await requireUser();
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File))
      throw new ApiError(
        400,
        "validation_failed",
        "Include an image in the file field.",
      );
    await changeAvatar(client, user.id, file);
    return Response.json(await getProfile(client, user.id));
  });
}
export function DELETE() {
  return handle(async () => {
    const { client, user } = await requireUser();
    await changeAvatar(client, user.id, null);
    return new Response(null, { status: 204 });
  });
}
