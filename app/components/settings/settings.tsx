"use client";
import { usernameSchema } from "@/app/lib/dataset-input";
import {
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { Monitor, Moon, Sun } from "lucide-react";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
import { DateText } from "../records";
import { changePassword, signOut } from "@/app/lib/auth/form-actions";
import { saveUsername } from "@/app/lib/api-client/me";
import type { Profile } from "@/app/types/api";
import { Picture } from "./picture";

const subscribeToMount = () => () => {};
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-4 rounded-md border bg-card p-5">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}
export function Settings({
  profile,
  email,
}: {
  profile: Profile;
  email: string;
}) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribeToMount,
    () => true,
    () => false,
  );
  const selectedTheme = mounted ? theme : undefined;
  const [name, setName] = useState(profile.username);
  const [error, setError] = useState("");
  const [busy, save] = useTransition();
  const [passwordError, setPasswordError] = useState("");
  const [changing, change] = useTransition();
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Section title="Profile">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = usernameSchema.safeParse(name);
            if (!parsed.success) return setError(parsed.error.issues[0].message);
            save(async () => {
              try {
                const saved = await saveUsername(parsed.data);
                setName((current) =>
                  current === name ? saved.username : current,
                );
                router.refresh();
                toast.success("Username saved.");
              } catch (e) {
                setError(
                  e instanceof Error ? e.message : "Could not save username.",
                );
              }
            });
          }}
        >
          <label className="grid gap-1.5 text-sm">
            Username
            <Input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError("");
              }}
              aria-invalid={!!error}
              aria-describedby={error ? "name-error" : undefined}
            />
          </label>
          {error && (
            <p
              id="name-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {error}
            </p>
          )}
          <label className="grid gap-1.5 text-sm">
            Email
            <Input
              value={email}
              readOnly
              className="bg-muted text-muted-foreground"
            />
          </label>
          <Button disabled={busy || name === profile.username}>
            {busy ? "Saving…" : "Save username"}
          </Button>
        </form>
      </Section>
      <Section title="Profile picture">
        <Picture profile={profile} />
      </Section>
      <Section title="Appearance">
        <p className="text-sm text-muted-foreground">
          Choose a theme for this browser.
        </p>
        <div
          role="group"
          aria-label="Appearance"
          className="flex flex-wrap gap-2"
        >
          {[
            { name: "Light", Icon: Sun },
            { name: "Dark", Icon: Moon },
            { name: "System", Icon: Monitor },
          ].map(({ name, Icon }) => (
            <Button
              key={name}
              variant={
                selectedTheme === name.toLowerCase() ? "secondary" : "outline"
              }
              aria-pressed={selectedTheme === name.toLowerCase()}
              onClick={() => setTheme(name.toLowerCase())}
            >
              <Icon />
              {name}
            </Button>
          ))}
        </div>
      </Section>
      <Section title="Account">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground">Role</dt>
            <dd>{profile.is_admin ? "Admin" : "Member"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Member since</dt>
            <dd>
              <DateText value={profile.created_at} />
            </dd>
          </div>
        </dl>
        <details className="border-y py-3">
          <summary className="cursor-pointer text-sm font-medium">
            Change password
          </summary>
          <form
            className="mt-4 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget,
                data = new FormData(form);
              setPasswordError("");
              change(async () => {
                try {
                  const result = await changePassword(
                    String(data.get("current")),
                    String(data.get("new")),
                  );
                  if (!result.ok) return setPasswordError(result.message);
                  form.reset();
                  toast.success("Password changed.");
                } catch {
                  setPasswordError(
                    "Could not change your password. Try again.",
                  );
                }
              });
            }}
          >
            <label className="grid gap-1 text-sm">
              Current password
              <Input
                type="password"
                autoComplete="current-password"
                name="current"
                required
              />
            </label>
            <label className="grid gap-1 text-sm">
              New password
              <Input
                type="password"
                autoComplete="new-password"
                name="new"
                required
                minLength={8}
              />
            </label>
            {passwordError && (
              <p role="alert" className="text-sm text-destructive">
                {passwordError}
              </p>
            )}
            <Button disabled={changing}>
              {changing ? "Updating…" : "Update password"}
            </Button>
          </form>
        </details>
        <form action={signOut}>
          <Button variant="outline">Sign out</Button>
        </form>
      </Section>
    </div>
  );
}
