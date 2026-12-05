import { Suspense } from "react";
import { AuthForm } from "@/app/components/auth-form";
export default function Page() {
  return (
    <Suspense fallback={<p>Loading form…</p>}>
      <AuthForm signup />
    </Suspense>
  );
}
