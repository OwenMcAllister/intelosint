import Link from "next/link";
import { EmptyState } from "@/app/components/records";
export default function Missing() {
  return (
    <EmptyState
      title="Persona unavailable"
      description="Check the record link or browse the persona directory."
      action={
        <Link className="underline" href="/personas">
          Browse personas
        </Link>
      }
    />
  );
}
