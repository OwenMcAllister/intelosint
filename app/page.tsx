import { Suspense } from "react";
import IntelosintLogo from "@/components/auth/intelosint-logo";
import { requireUser } from "@/utils/supabase/auth";

export default function Home() {
  return (
    <Suspense fallback={null}>
      <SignedInLanding />
    </Suspense>
  );
}

async function SignedInLanding() {
  await requireUser();
  return (
    <main className="flex min-h-screen flex-col bg-black text-white selection:bg-[#00ff8c] selection:text-black">
      <header className="flex h-[76px] items-center border-b border-white/15 px-6 sm:px-10 lg:px-16">
        <IntelosintLogo />
      </header>
      <section className="flex flex-1 items-center justify-center px-6 py-16 text-center">
        <h1 className="font-mono text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">
          you are signed in
        </h1>
      </section>
    </main>
  );
}
