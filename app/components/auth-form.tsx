"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, Mail } from "lucide-react";
import { safeNext } from "../lib/auth/next";
import { signIn, signUp } from "../lib/auth/form-actions";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
export function AuthForm({ signup = false }: { signup?: boolean }) {
  const params = useSearchParams(),
    router = useRouter(),
    next = safeNext(params.get("next"));
  const [shown, show] = useState(false),
    [pending, wait] = useState(false),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [confirmed, confirm] = useState("");
  const title = signup ? "Create an account" : "Sign in";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget),
      email = String(data.get("email") ?? "").trim(),
      password = String(data.get("password") ?? ""),
      username = String(data.get("username") ?? "").trim(),
      issues: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      issues.email = "Enter a valid email address.";
    if (!password || (signup && password.length < 8))
      issues.password = signup
        ? "Use at least eight characters."
        : "Enter your password.";
    if (signup && !username) issues.username = "Enter a username.";
    setErrors(issues);
    if (Object.keys(issues).length) {
      event.currentTarget
        .querySelector<HTMLInputElement>(
          '[name="' + Object.keys(issues)[0] + '"]',
        )
        ?.focus();
      return;
    }
    wait(true);
    try {
      const result = signup
        ? await signUp({ email, password, username, next })
        : await signIn({ email, password, next });
      if (!result.ok) setErrors({ [result.field ?? "form"]: result.message });
      else if (result.needsEmailConfirmation) confirm(email);
      else {
        router.replace(next);
        router.refresh();
      }
    } catch {
      setErrors({ form: "Unable to connect. Try again." });
    } finally {
      wait(false);
    }
  }
  const other =
    (signup ? "/login" : "/signup") +
    (next === "/" ? "" : "?next=" + encodeURIComponent(next));
  return (
    <section className="w-full max-w-sm rounded-lg border bg-card p-6 sm:p-8">
      {confirmed ? (
        <div role="status" className="space-y-3">
          <Mail />
          <h1 className="text-xl font-semibold">Check your email</h1>
          <p className="text-sm text-muted-foreground">
            Follow the confirmation link sent to{" "}
            <strong className="wrap-anywhere">{confirmed}</strong>.
          </p>
          <Link className="text-sm underline" href={other}>
            Back to sign in
          </Link>
        </div>
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {signup
              ? "Create your Intelosint workspace account."
              : "Access your Intelosint workspace."}
          </p>
          <form className="mt-6 space-y-4" noValidate onSubmit={submit}>
            {(signup
              ? ["username", "email", "password"]
              : ["email", "password"]
            ).map((name) => (
              <div key={name} className="space-y-2">
                <Label htmlFor={name} className="capitalize">
                  {name}
                </Label>
                <div className="relative">
                  <Input
                    id={name}
                    name={name}
                    type={
                      name === "password"
                        ? shown
                          ? "text"
                          : "password"
                        : name === "email"
                          ? "email"
                          : "text"
                    }
                    autoComplete={
                      name === "password"
                        ? signup
                          ? "new-password"
                          : "current-password"
                        : name
                    }
                    required
                    aria-invalid={!!errors[name]}
                    aria-describedby={
                      [
                        signup && name === "password" && "password-hint",
                        errors[name] && name + "-error",
                      ]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                    className={name === "password" ? "pr-10" : undefined}
                  />
                  {name === "password" && (
                    <button
                      type="button"
                      aria-label={shown ? "Hide password" : "Show password"}
                      aria-pressed={shown}
                      className="absolute inset-y-0 right-0 grid w-9 place-items-center text-muted-foreground"
                      onClick={() => show(!shown)}
                    >
                      {shown ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  )}
                </div>
                {signup && name === "password" && (
                  <p
                    id="password-hint"
                    className="text-xs text-muted-foreground"
                  >
                    Minimum 8 characters.
                  </p>
                )}
                {errors[name] && (
                  <p
                    role="alert"
                    id={name + "-error"}
                    className="text-xs text-destructive"
                  >
                    {errors[name]}
                  </p>
                )}
              </div>
            ))}
            {errors.form && (
              <p role="alert" className="text-sm text-destructive">
                {errors.form}
              </p>
            )}
            <Button className="w-full" disabled={pending}>
              {pending ? "Please wait…" : title}
            </Button>
          </form>
          <p className="mt-5 text-center text-sm text-muted-foreground">
            {signup ? "Already registered?" : "New to Intelosint?"}{" "}
            <Link
              className="text-foreground underline underline-offset-4"
              href={other}
            >
              {signup ? "Sign in" : "Create an account"}
            </Link>
          </p>
        </>
      )}
    </section>
  );
}
