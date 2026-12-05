import { Brand } from "../components/brand";
import { ThemeToggle } from "../components/theme";
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <main className="sweep-grid grid min-h-dvh place-items-center px-4 py-16">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-sm">
        <div className="mb-5 text-lg">
          <Brand />
        </div>
        {children}
      </div>
    </main>
  );
}
