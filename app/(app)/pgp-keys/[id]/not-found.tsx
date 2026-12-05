import Link from "next/link";
import { EmptyState } from "@/app/components/records";
export default function Missing() {
  return (
    <EmptyState
      title="Public key unavailable"
      description="Check the record link or browse the public key directory."
      action={
        <Link className="underline" href="/pgp-keys">
          Browse public keys
        </Link>
      }
    />
  );
}
