import { Input } from "../ui/input";
import { DirectoryFilters } from "../directory-filters";
import { Constants } from "@/app/types/database";
export function Filters({ q, motivation }: { q: string; motivation: string }) {
  return (
    <DirectoryFilters>
      <Input
        className="max-w-sm"
        name="q"
        defaultValue={q}
        aria-label="Search actors"
        placeholder="Search names or aliases…"
      />
      <select
        name="motivation"
        aria-label="Motivation"
        className="h-9 rounded-md border bg-background px-3 text-sm capitalize"
        defaultValue={motivation}
      >
        <option value="">All motivations</option>
        {Constants.public.Enums.actor_motivation.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </select>
    </DirectoryFilters>
  );
}
