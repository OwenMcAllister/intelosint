"use client";

import { useActionState, useState } from "react";
import { authenticate } from "./authenticate";
import AuthInput from "./auth-input";
import AuthMessage from "./auth-message";
import { getPasswordRequirements } from "./password-requirements";

type AuthFormProps = { mode: "login" | "signup" };

export default function AuthForm({ mode }: AuthFormProps) {
  const isSignup = mode === "signup";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [editCount, setEditCount] = useState(0);
  const [submission, handleSubmit, isLoading] = useActionState(
    async (_previous: unknown, formData: FormData) => {
      return { warning: await authenticate(mode, formData), editCount };
    },
    null,
  );
  const passwordRequirements = getPasswordRequirements(password);
  const warning = submission?.editCount === editCount ? submission.warning : null;

  return (
    <form action={handleSubmit} onChange={() => setEditCount(count => count + 1)} className="space-y-5">
      <AuthInput
        id="email"
        name="email"
        label="Email"
        type="email"
        autoComplete="email"
        required
        value={email}
        warning={warning?.field === "email" ? warning.message : undefined}
        onChange={(event) => setEmail(event.target.value)}
        placeholder="you@email.com"
      />
      <div className="space-y-2">
        <AuthInput
          id="password"
          name="password"
          label="Password"
          type="password"
          autoComplete={isSignup ? "new-password" : "current-password"}
          minLength={isSignup ? 8 : undefined}
          aria-describedby={isSignup && password.length > 0 ? "password-requirements" : undefined}
          required
          value={password}
          warning={warning?.field === "password" ? warning.message : undefined}
          onChange={(event) => setPassword(event.target.value)}
          placeholder={isSignup ? "Choose a strong password" : "••••••••"}
        />
        {isSignup && password.length > 0 && (
          <ul
            id="password-requirements"
            aria-label="Password requirements"
            aria-live="polite"
            className="space-y-1 px-0.5"
          >
            {passwordRequirements.map(({ label, met }) => (
              <li key={label} className={`flex items-center gap-2 font-mono text-xs ${met ? "text-[#00ff8c]" : "text-white/65"}`}>
                <span className="grid size-3.5 shrink-0 place-items-center" aria-hidden="true">
                  {met ? (
                    <svg viewBox="0 0 16 16" fill="none" className="size-3.5">
                      <path d="m3 8 3.2 3.2L13 4.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    <span className="size-2 border border-current" />
                  )}
                </span>
                {label}
              </li>
            ))}
          </ul>
        )}
      </div>
      {isSignup && (
        <AuthInput
          id="confirm-password"
          name="confirm-password"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          warning={warning?.field === "confirm-password" ? warning.message :
            confirmPassword.length > 0 && confirmPassword !== password ? "Passwords do not match." : undefined}
          required
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          placeholder="Enter your password again"
        />
      )}
      {warning && !warning.field && <AuthMessage>{warning.message}</AuthMessage>}
      <button
        type="submit"
        disabled={isLoading}
        className="flex min-h-12 w-full items-center justify-center gap-2 border border-[#00ff8c] bg-[#00ff8c] px-4 font-mono text-sm font-bold text-black transition-colors hover:border-[#00e5ff] hover:bg-[#00e5ff] active:bg-[#00e5ff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00e5ff] disabled:cursor-wait disabled:opacity-70"
      >
        {isLoading ? "Please wait…" : isSignup ? "Create account" : "Sign in"}
        {!isLoading && (
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4">
            <path d="M4.5 10h10m-4-4 4 4-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>
    </form>
  );
}
