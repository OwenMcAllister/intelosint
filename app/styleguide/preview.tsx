import { AdminExamples } from "./admin";
import { Suspense } from "react";
import { Styleguide } from "./styleguide";
import { AppShell } from "../components/shell";
import { PageSkeleton } from "../components/records";
import { fixtureProfile } from "../lib/fixtures";

async function Examples({ searchParams }: PageProps<"/styleguide">) {
  const { actor } = await searchParams;
  return (
    <AdminExamples query={typeof actor === "string" ? actor : undefined} />
  );
}
export default function Page(props: PageProps<"/styleguide">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AppShell profile={fixtureProfile}>
        <Examples {...props} />
        <Styleguide />
      </AppShell>
    </Suspense>
  );
}
