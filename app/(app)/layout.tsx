import { AdminProvider } from "@/app/components/admin/form";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentProfile } from "../lib/session";
import { AppShell } from "../components/shell";
import { PageSkeleton } from "../components/records";
async function Workspace({ children }: { children: React.ReactNode }) {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  return (
    <AppShell profile={profile}>
      <AdminProvider isAdmin={profile.is_admin}>{children}</AdminProvider>
    </AppShell>
  );
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Workspace>{children}</Workspace>
    </Suspense>
  );
}
