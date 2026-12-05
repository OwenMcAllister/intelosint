import { redirect } from "next/navigation";
import { getCurrentProfile } from "@/app/lib/session";
import { getAccountEmail } from "@/app/lib/auth/account";
import { PageHeader } from "@/app/components/records";
import { Settings } from "@/app/components/settings/settings";

export const metadata = { title: "Settings" };
export default async function Page() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login?next=/settings");
  return (
    <>
      <PageHeader
        title="Settings"
        description="Manage your profile, appearance and sign-in details."
      />
      <Settings profile={profile} email={await getAccountEmail()} />
    </>
  );
}
