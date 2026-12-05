"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export function DirectoryFilters({ children }: { children: ReactNode }) {
  const router = useRouter(),
    path = usePathname(),
    params = useSearchParams();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    function restore(force: boolean) {
      for (const control of Array.from(ref.current?.elements ?? [])) {
        if (!(
          control instanceof HTMLInputElement ||
          control instanceof HTMLSelectElement
        ))
          continue;
        const value =
          new URLSearchParams(location.search).get(control.name) ?? "";
        if (control instanceof HTMLInputElement && control.type === "checkbox")
          control.checked = value === control.value;
        else if (force || document.activeElement !== control)
          control.value = value;
      }
    }
    restore(false);
    const back = () => {
      clearTimeout(timer.current);
      restore(true);
    };
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("popstate", back);
    };
  }, [params]);
  useEffect(() => () => clearTimeout(timer.current), []);
  function apply(form: HTMLFormElement) {
    clearTimeout(timer.current);
    const query = new URLSearchParams(location.search);
    for (const control of Array.from(form.elements)) {
      if (!(
        control instanceof HTMLInputElement ||
        control instanceof HTMLSelectElement
      ))
        continue;
      const value = control.value.trim();
      if (
        value &&
        !(
          control instanceof HTMLInputElement &&
          control.type === "checkbox" &&
          !control.checked
        )
      )
        query.set(control.name, value);
      else query.delete(control.name);
    }
    query.delete("offset");
    router.push(path + "?" + query, { scroll: false });
  }
  return (
    <form
      ref={ref}
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        apply(event.currentTarget);
      }}
      onChange={(event) => {
        const form = event.currentTarget;
        clearTimeout(timer.current);
        if (
          event.target instanceof HTMLInputElement &&
          event.target.type === "text"
        )
          timer.current = setTimeout(() => apply(form), 300);
        else apply(form);
      }}
    >
      {children}
    </form>
  );
}
