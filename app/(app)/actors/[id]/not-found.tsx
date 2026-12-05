import Link from "next/link";
import { EmptyState } from "@/app/components/records";
export default function Missing() {
  return (
    <EmptyState
      title="Actor unavailable"
      description="Check the record link or browse the actor directory."
      action={
        <Link className="underline" href="/actors">
          Browse actors
        </Link>
      }
    />
  );
}
