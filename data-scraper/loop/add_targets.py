#!/usr/bin/env python3
"""
Turn link-check results ({name, difficulty, handles:[{platform, handle, status, evidence_url, platform_user_id?}]})
into targets.yaml `people:` entries. Validator-owned helper; prints YAML (append by hand or with --append).

usage: add_targets.py checked.json --meta meta.json [--append]
meta.json: {"<name substring>": {"slug": "...", "display_name": "...", "category": "..."}}
"""
import argparse, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import score as S

LEAF = {"facebook", "vk", "discord", "snapchat", "kwai", "truth_social", "gettr", "linkedin", "bip", "nsosyal", "patreon"}
PLAT = {"x_twitter": "x", "telegram_secondary": "telegram", "twitter": "x"}
EDGE_TYPE = {"twitch": "about_panel", "youtube": "about_panel", "kick": "self_declared_website_field", "telegram": "self_declared_bio_url",
             "x": "self_declared_website_field", "instagram": "self_declared_bio_url", "tiktok": "self_declared_website_field",
             "website": "hub_website", "linktree": "linktree", "taplink": "linktree"}


def accepted_for(plat, handle, uid=None):
    h = handle
    if plat == "twitch": return [f"https://www.twitch.tv/{h}", "https://gql.twitch.tv/gql"]
    if plat == "youtube":
        out = [f"https://www.youtube.com/@{h}"]
        if uid: out.append(f"https://www.youtube.com/channel/{uid}")
        if h.startswith("UC"): out = [f"https://www.youtube.com/channel/{h}"]
        return out
    if plat == "telegram": return [f"https://t.me/{h}", f"https://t.me/s/{h}"]
    if plat == "x": return [f"https://x.com/{h}", "https://api.x.com/graphql"]
    if plat == "website": return [f"https://www.{h}", f"https://{h}"]
    if plat == "linktree": return [f"https://linktr.ee/{h}"]
    if plat == "kick": return [f"https://kick.com/api/v2/channels/{h}", f"https://kick.com/{h}"]
    if plat == "instagram": return [f"https://www.instagram.com/{h}/embed/", f"https://www.threads.com/@{h}"]
    if plat == "tiktok": return [f"https://www.tiktok.com/@{h}"]
    return [f"https://{h}"]


def clean_handle(plat, raw):
    h = raw.strip()
    m = re.match(r"^(channel/)?(UC[\w-]{20,})(\s*\(@?([\w.-]+)\))?$", h)
    if plat == "youtube" and m:
        uid = m.group(2); hh = m.group(4) or uid
        return hh, uid
    h = re.sub(r"^(c/|user/|channel/|@)", "", h)
    if plat == "linkedin": return h, None
    return h.split()[0], None


def parse_other(raw):
    """'VK m0nesyof' -> ('vk','m0nesyof'); 'Facebook x' -> ('facebook','x'); 'website gordonua.com' -> ('website','gordonua.com')"""
    m = re.match(r"^(VK|Facebook|website|Twitch|Telegram|Instagram|TikTok|YouTube|Kick|Discord)\s+(\S+)$", raw.strip(), re.I)
    if not m: return None, None
    plat = m.group(1).lower()
    return plat, m.group(2)


def q(s):
    s = str(s)
    return "'" + s.replace("'", "''") + "'" if re.search(r"[\"':{}\[\],#&*!|>%@`]|^\s|\s$", s) else s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("checked"); ap.add_argument("--meta", required=True); ap.add_argument("--append", action="store_true")
    ap.add_argument("--targets", default=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "targets.yaml"))
    a = ap.parse_args()
    people = json.load(open(a.checked)); meta = json.load(open(a.meta))
    out = []
    for p in people:
        mkey = next((k for k in meta if k.lower() in p["name"].lower()), None)
        if not mkey:
            print(f"# SKIP {p['name']}: no meta", file=sys.stderr); continue
        m = meta[mkey]
        profiles = {}  # (plat, handle) -> dict
        edges = []
        confirmed = [h for h in p["handles"] if h.get("status") == "confirmed"]
        for h in confirmed:
            plat = PLAT.get(h["platform"], h["platform"])
            if plat == "other":
                plat, hh = parse_other(h["handle"])
                if not plat or plat not in LEAF | {"website"}:
                    print(f"#   skip other: {h['handle']!r}", file=sys.stderr); continue
                uid = None
            else:
                hh, uid = clean_handle(plat, h["handle"])
                uid = h.get("platform_user_id") or uid
            key = (plat, hh)
            d = profiles.setdefault(key, {"platform": plat, "handle": hh})
            if uid: d["platform_user_id"] = uid
            if plat == "telegram": d["kind"] = "channel"
            if plat in LEAF or (plat == "website" and not m.get("hub_sites", []).count(hh)): d["leaf"] = True
            ev = h.get("evidence_url") or ""
            if ev:
                fplat, fh = S.url_to_target(ev)
                fh_real = None
                # find the from profile by normalized handle among confirmed handles (any platform)
                for h2 in confirmed:
                    p2 = PLAT.get(h2["platform"], h2["platform"])
                    if p2 == "other": p2, cand = parse_other(h2["handle"]); cand = cand or ""
                    else: cand, _ = clean_handle(p2, h2["handle"])
                    if p2 == fplat and S.norm_handle(p2, cand) == fh: fh_real = cand; break
                if fplat == "website":
                    fh_real = fh  # domain
                    profiles.setdefault(("website", fh), {"platform": "website", "handle": fh, "kind": "hub_site", "hub": True})
                    profiles[("website", fh)].pop("leaf", None); profiles[("website", fh)]["hub"] = True
                if fh_real and (fplat, S.norm_handle(fplat, fh_real)) != (plat, S.norm_handle(plat, hh)):
                    fuid = profiles.get((fplat, fh_real), {}).get("platform_user_id")
                    edges.append({"from": f"{fplat}/{fh_real}", "to": f"{plat}/{hh}", "edge_type": EDGE_TYPE.get(fplat, "self_declared_bio_url"),
                                  "evidence_url": ev, "accepted": accepted_for(fplat, fh_real, fuid)})
        # mark hubs
        froms = {e["from"] for e in edges}
        for (plat, hh), d in profiles.items():
            if f"{plat}/{hh}" in froms: d["hub"] = True
        # dedupe edges
        seen = set(); uniq = []
        for e in edges:
            k = (e["from"], e["to"])
            if k in seen: continue
            seen.add(k); uniq.append(e)
        lines = [f"  - slug: {m['slug']}", f"    display_name: {q(m['display_name'])}", f"    category: {m['category']}", f"    difficulty: {p.get('difficulty') or 'medium_handles_differ'}"]
        if m.get("account_kind"): lines.append(f"    account_kind: {m['account_kind']}")
        lines.append("    profiles:")
        for d in profiles.values():
            parts = [f"platform: {d['platform']}", f"handle: {q(d['handle'])}"]
            for k in ("kind", "platform_user_id", "hub", "leaf", "account_kind"):
                if k in d: parts.append(f"{k}: {str(d[k]).lower() if isinstance(d[k], bool) else q(d[k])}")
            lines.append("      - {" + ", ".join(parts) + "}")
        lines.append("    declared_links:" if uniq else "    declared_links: []")
        for e in uniq:
            acc = ", ".join(f'"{x}"' for x in e["accepted"])
            lines.append(f'      - {{from: {e["from"]}, to: {e["to"]}, edge_type: {e["edge_type"]}, evidence_url: "{e["evidence_url"]}", accepted: [{acc}], field: {"panel" if e["edge_type"]=="about_panel" else "footer" if e["edge_type"]=="hub_website" else "bio"}}}')
        out.append("\n".join(lines))
        print(f"# {m['slug']}: {len(profiles)} profiles ({sum(1 for d in profiles.values() if not d.get('leaf'))} fetch), {len(uniq)} edges", file=sys.stderr)
    text = "\n\n" + "\n\n".join(out) + "\n"
    if a.append:
        with open(a.targets, "a", encoding="utf-8") as f: f.write(text)
        print(f"appended {len(out)} people to {a.targets}", file=sys.stderr)
    else:
        print(text)


if __name__ == "__main__":
    main()
