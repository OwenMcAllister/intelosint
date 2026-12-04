import { useState, type ChangeEvent, type InputHTMLAttributes } from "react";
import AuthMessage from "./auth-message";

type AuthInputProps = {
  id: string;
  label: string;
  warning?: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "value" | "onChange">;

export default function AuthInput({
  id, label, warning, value, onChange, onInvalid, className = "", ...inputProps
}: AuthInputProps) {
  const [validationMessage, setValidationMessage] = useState("");
  const message = warning || validationMessage;
  const warningId = message ? `${id}-warning` : undefined;
  const describedBy = [inputProps["aria-describedby"], warningId].filter(Boolean).join(" ");
  return (
    <div>
      <label htmlFor={id} className="mb-2 block font-mono text-xs uppercase tracking-[0.12em] text-white/90">
        {label}
      </label>
      <input
        id={id}
        value={value}
        onChange={(event) => {
          setValidationMessage("");
          onChange(event);
        }}
        onInvalid={(event) => {
          event.preventDefault();
          const input = event.currentTarget;
          const invalidMessage = input.validity.tooShort ? "Too short." : `Invalid ${label.toLowerCase()}.`;
          setValidationMessage(input.validity.valueMissing ? "Required." : invalidMessage);
          if (input === input.form?.querySelector("input:invalid")) input.focus();
          onInvalid?.(event);
        }}
        className={`h-11 w-full rounded-none border border-white/25 bg-black px-3.5 font-mono text-sm text-white outline-none transition placeholder:text-white/45 hover:border-white/50 focus:border-[#00e5ff] focus:ring-2 focus:ring-[#00e5ff]/25 ${className}`}
        {...inputProps}
        aria-invalid={message ? true : inputProps["aria-invalid"]}
        aria-describedby={describedBy || undefined}
      />
      {message && <AuthMessage id={warningId}>{message}</AuthMessage>}
    </div>
  );
}
