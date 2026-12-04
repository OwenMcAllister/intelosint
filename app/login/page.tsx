import AuthForm from "../../components/auth/auth-form";
import IntelosintLogo from "../../components/auth/intelosint-logo";
import Link from "next/link";
import AuthFlavorText from "../../components/auth/auth-flavor-text";

export default function LoginPage() {
  return (
    <main className="relative flex min-h-screen flex-col overflow-hidden bg-black text-white selection:bg-[#00ff8c] selection:text-black">
      <header className="relative z-10 flex h-[76px] items-center justify-between border-b border-white/15 px-6 sm:px-10 lg:px-16">
        <IntelosintLogo />
      </header>

      <div className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 items-center gap-14 px-6 py-12 sm:px-10 lg:grid-cols-[1fr_440px] lg:gap-20 lg:px-12 lg:py-16">
        <AuthFlavorText />

        <section className="mx-auto w-full max-w-[420px] border border-white/25 bg-[#080808] p-7 sm:p-9">
          <div className="mb-7 border-b border-white/20 pb-5">
            <h2 className="font-mono text-[1.55rem] font-semibold tracking-[-0.04em] text-white">Sign in to Intelosint</h2>
          </div>
          <AuthForm mode="login" />
          <p className="mt-6 text-center text-sm text-white/65">
            New to Intelosint?{" "}
            <Link href="/signup" className="font-semibold text-[#00ff8c] underline decoration-[#00ff8c]/50 underline-offset-4 hover:text-[#00e5ff] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#00e5ff]">
              Create an account
            </Link>
          </p>
        </section>
      </div>
    </main>
  );
}
