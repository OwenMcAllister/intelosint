import Link from "next/link";
import { EmptyState } from "./components/records";
export default function NotFound() {
  return (
    <main className="mx-auto max-w-xl p-8">
      <EmptyState
        title="Record or page unavailable"
        description="Check the link or return to the dashboard."
        action={
          <Link className="text-sm underline" href="/">
            Dashboard
          </Link>
        }
      />
    </main>
  );
}
