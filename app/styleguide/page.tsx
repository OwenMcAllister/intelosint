import { notFound } from "next/navigation";

export default async function Page(props: PageProps<"/styleguide">) {
  if (process.env.NODE_ENV === "development") {
    const { default: Preview } = await import("./preview");
    return <Preview {...props} />;
  }
  notFound();
}
