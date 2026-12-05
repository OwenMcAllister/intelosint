import {
  AtSign,
  BookOpen,
  Camera,
  Code2,
  Globe,
  Hash,
  Link2,
  MessagesSquare,
  Music2,
  Network,
  Send,
  Video,
} from "lucide-react";
const platforms = {
  alias: ["Official-record alias", BookOpen],
  website: ["Website", Globe],
  x: ["X", AtSign],
  youtube: ["YouTube", Video],
  telegram: ["Telegram", Send],
  linkedin: ["LinkedIn", Network],
  mastodon: ["Mastodon", MessagesSquare],
  bluesky: ["Bluesky", Hash],
  instagram: ["Instagram", Camera],
  github: ["GitHub", Code2],
  tiktok: ["TikTok", Music2],
  facebook: ["Facebook", Network],
} as const;
export function platformSlug(platform: string) {
  const name = platform.trim().toLowerCase();
  return name === "official-record alias" ? "alias" : name;
}
function platformEntry(platform: string) {
  return Object.entries(platforms).find(
    ([key]) => key === platformSlug(platform),
  )?.[1];
}
export function platformLabel(platform: string) {
  return (
    platformEntry(platform)?.[0] ?? (platform.trim() || "Unknown platform")
  );
}
export function platformIcon(platform: string) {
  return platformEntry(platform)?.[1] ?? Link2;
}
export function displayHandle(handle: string) {
  const colon = handle.indexOf(":");
  return colon > 0 &&
    Object.hasOwn(platforms, handle.slice(0, colon).toLowerCase())
    ? handle.slice(colon + 1)
    : handle;
}
export function groupFingerprint(value: string) {
  return (
    value
      .replace(/\s/g, "")
      .toUpperCase()
      .match(/.{1,4}/g)
      ?.join(" ") ?? ""
  );
}
export function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toISOString().slice(0, 10);
}
