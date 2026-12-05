import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";

const read = (file: string) => readFileSync(file, "utf8");

it("keeps local CLI link metadata out of the published tree", () => {
  expect(execFileSync("git", ["ls-files", "supabase/.temp"], {encoding: "utf8"})).toBe("");
  execFileSync("git", ["check-ignore", "supabase/.temp/linked-project.json"]);
});

it("ships the upstream redistribution notices with the vendored assets", () => {
  const notices = read("THIRD_PARTY_NOTICES.md");
  for (const fragment of ["app/components/ui/", "Copyright (c) 2023 shadcn", "Permission is hereby granted"])
    expect(notices).toContain(fragment);
  for (const license of ["geist/LICENSE.txt", "lucide-react/LICENSE", "next/license.md"])
    expect(notices).toContain(read("node_modules/" + license).trim());
});

it("lists every live migration in deployment order and documents hosted bootstrap", () => {
  const deployment = read("documentation/deployment.md");
  const migrations = readdirSync("supabase/migrations").filter(name => name.endsWith(".sql")).sort();
  const ordered = [...deployment.matchAll(/^\d+\. (\d+_\w+\.sql)/gm)].map(match => match[1]);
  expect(ordered).toEqual(migrations);
  const hosted = read("README.md").split("## Deploying against a hosted Supabase project")[1];
  const steps = ["npm start", "Sign up the intended administrator", "update public.profiles", "Sign in as the promoted account"];
  for (const [index, step] of steps.entries()) {
    expect(hosted.indexOf(step)).toBeGreaterThan(index ? hosted.indexOf(steps[index - 1]) : -1);
  }
  for (const step of ["documentation/deployment.md", "/auth/callback", "/auth/confirm", "update public.profiles", "profile-avatars", "persona-avatars"])
    expect(hosted).toContain(step);
});
