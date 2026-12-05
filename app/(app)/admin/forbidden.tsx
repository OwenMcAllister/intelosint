import Link from "next/link";
import { EmptyState } from "@/app/components/records";
export default function Forbidden() {
  return (
    <EmptyState
      title="403 · Administrator access required"
      description="Your member account can browse and search the shared dataset."
      action={
        <Link className="underline" href="/search">
          Search records
        </Link>
      }
    />
  );
}
