import { requireUser } from "../api/auth";
export async function getAccountEmail() {
  return (await requireUser()).user.email ?? "";
}
