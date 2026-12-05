"use client";
import { ThemeProvider, useTheme } from "next-themes";
import { Toaster } from "./ui/sonner";
import { TooltipProvider } from "./ui/tooltip";
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      <TooltipProvider>{children}</TooltipProvider>
      <Toaster />
    </ThemeProvider>
  );
}
import { Moon, Sun } from "lucide-react";
export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return (
    <label className="relative inline-flex size-8 items-center justify-center rounded hover:bg-accent focus-within:ring-2">
      <Sun size={16} className="dark:hidden" />
      <Moon size={16} className="hidden dark:block" />
      <select
        aria-label="Color theme"
        className="absolute inset-0 w-full cursor-pointer opacity-0"
        value={theme ?? "system"}
        onChange={(event) => setTheme(event.target.value)}
      >
        {["system", "light", "dark"].map((mode) => (
          <option key={mode} value={mode}>
            {mode[0].toUpperCase() + mode.slice(1)}
          </option>
        ))}
      </select>
    </label>
  );
}
