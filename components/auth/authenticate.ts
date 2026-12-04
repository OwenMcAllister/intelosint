import { createSupabaseComponentClient } from "@/utils/supabase/clients/component";
import { getPasswordRequirements } from "./password-requirements";

type AuthWarning = {
  field?: "email" | "password" | "confirm-password";
  message: string;
};

// Match the address syntax used by the form's email input.
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

function providerWarning(code: string | undefined): AuthWarning {
  switch (code) {
    case "email_address_invalid":
      return { field: "email", message: "Invalid email." };
    case "email_exists":
    case "user_already_exists":
      return { field: "email", message: "Email already registered." };
    case "weak_password":
      return { field: "password", message: "Weak password." };
    case "invalid_credentials":
      return { message: "Invalid login information." };
    case "over_request_rate_limit":
      return { message: "Too many attempts." };
    default:
      return { message: "Authentication failed." };
  }
}

export async function authenticate(
  mode: "login" | "signup",
  formData: FormData,
): Promise<AuthWarning | null> {
  const rawEmail = formData.get("email");
  const email = typeof rawEmail === "string" ? rawEmail.trim() : "";
  const password = formData.get("password");
  if (!emailPattern.test(email)) {
    return { field: "email", message: "Enter a valid email address." };
  }
  if (typeof password !== "string" || !password.length) {
    return { field: "password", message: "Enter your password." };
  }

  try {
    if (mode === "signup") {
      if (getPasswordRequirements(password).some(({ met }) => !met)) {
        return { field: "password", message: "Weak password." };
      }
      if (password !== formData.get("confirm-password")) {
        return { field: "confirm-password", message: "Passwords do not match." };
      }

      const displayName = email.split("@")[0];
      const username = `${displayName}-${crypto.randomUUID()}`;
      const { data, error } = await createSupabaseComponentClient().auth.signUp({
        email,
        password,
        options: {
          data: { username, display_name: displayName },
        },
      });
      if (error) return providerWarning(error.code);
      if (!data.session) return { message: "Unable to start your session." };
    } else {
      const { data, error } = await createSupabaseComponentClient().auth.signInWithPassword({ email, password });
      if (error) return providerWarning(error.code);
      if (!data.session) return { message: "Invalid login information." };
    }
  } catch {
    return { message: "Unable to complete authentication." };
  }

  window.location.replace("/");
  return null;
}
