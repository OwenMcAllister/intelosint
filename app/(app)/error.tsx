"use client";
import { Button } from "../components/ui/button";
import { ErrorState } from "../components/records";
export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <ErrorState
      message="This view could not be loaded."
      action={
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      }
    />
  );
}
