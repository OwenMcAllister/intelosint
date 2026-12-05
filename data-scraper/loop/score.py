#!/usr/bin/env python3
"""
Validator-owned scorer for the COMP 426 OSINT persona graph.  Do not edit from the collector side.

    score = 0.6 * coverage + 0.4 * edge_recall

coverage     weighted mean over fetch cells (targets.yaml profiles without `leaf: true`) of
             required-fields-present / required-fields.  Core platforms weigh 1.0, others 0.5.
             A cell the validator marked "mismatch" scores 0.
edge_recall  mean over declared_links in targets.yaml:
             1.0  a self-declared link row exists from the right profile to the right target, its evidence_url
                  starts with an accepted prefix, and BOTH evidence_snippet and the target handle are literally
                  present in the raw file at evidence_raw_path
             0.5  the row exists but an evidence check fails
             0.0  no row, or the validator marked the edge "bad"

usage: score.py [--repo DIR] [--db PATH] [--targets PATH] [--validation PATH] [--json OUT] [-v]
"""
import argparse, gzip, html, json, os, re, signal, sqlite3, sys
from urllib.parse import urlparse, unquote

import yaml

CORE = {"x", "instagram", "twitch", "telegram"}
WEIGHT_OTHER = 0.5
COMMON = ["display_name", "canonical_url", "raw_json", "source_method", "source_url", "fetched_at", "http_status"]
AVATAR = ["avatar_url", "avatar_path", "avatar_sha256", "avatar_phash"]
REQUIRED = {
    "x":         COMMON + AVATAR + ["platform_user_id", "bio", "follower_count", "following_count", "post_count", "verified", "account_created_at", "posts"],
    "instagram": COMMON + AVATAR + ["platform_user_id", "bio", "follower_count", "post_count", "verified", "posts"],
    "twitch":    COMMON + AVATAR + ["platform_user_id", "bio", "follower_count", "verified", "verified_type", "account_created_at", "posts"],
    "telegram":  COMMON + AVATAR + ["bio", "follower_count", "verified", "account_created_at", "posts"],
    "youtube":   COMMON + AVATAR + ["platform_user_id", "bio", "follower_count", "post_count", "verified", "account_created_at", "posts"],
    "tiktok":    COMMON + AVATAR + ["platform_user_id", "bio", "follower_count", "following_count", "post_count", "verified", "account_created_at"],
    "kick":      COMMON + AVATAR + ["platform_user_id", "bio", "follower_count", "verified"],
    "github":    COMMON + AVATAR + ["platform_user_id", "bio", "follower_count", "account_created_at"],
    "bluesky":   COMMON + AVATAR + ["platform_user_id", "bio", "follower_count", "account_created_at", "posts"],
    "mastodon":  COMMON + AVATAR + ["platform_user_id", "bio", "follower_count", "account_created_at", "posts"],
    "website":   COMMON + ["declared_links_json"],
    "linktree":  COMMON + ["avatar_url", "declared_links_json"],
    "taplink":   COMMON + ["declared_links_json"],
    "official_record": COMMON + ["declared_links_json"],
}
SELF_DECLARED = {"platform_verified_link", "self_declared_website_field", "self_declared_bio_url",
                 "about_panel", "linktree", "hub_website", "post_link", "official_attribution"}
SANCTIONED = {"twitch_helix", "yt_data_api", "tg_bot_api", "github_rest", "bsky_appview", "bsky_dns_plc",
              "mastodon_rest", "mastodon_webfinger", "kick_api_v2", "steam_xml", "discord_invite",
              "tme_preview", "tme_feed", "tme_post_embed", "twitch_jsonld", "yt_oembed", "tiktok_oembed",
              "x_oembed", "x_api_v2_paid", "ig_business_discovery", "wayback_snapshot", "declared_only", "official_record_html"}


# ----------------------------------------------------------------------------- normalisation
def norm_handle(platform, h):
    h = (h or "").strip()
    h = re.sub(r"^https?://", "", h, flags=re.I)
    h = re.sub(r"^www\.", "", h, flags=re.I)
    h = unquote(h).strip("/").lstrip("@").lower()
    if platform == "youtube":
        h = re.sub(r"^(m\.)?youtube\.com/", "", h)
        h = re.sub(r"^(channel/|user/|c/|@)", "", h)
        h = h.split("/")[0]
    elif platform == "telegram":
        h = re.sub(r"^(t\.me/|telegram\.me/)", "", h)
        h = re.sub(r"^s/", "", h)
        h = h.split("/")[0]
    elif platform == "linkedin":
        h = re.sub(r"^linkedin\.com/", "", h)
        h = re.sub(r"^(in/|company/)", "", h).split("/")[0]
    elif platform == "linktree":
        h = re.sub(r"^linktr\.ee/", "", h).split("/")[0]
    elif platform == "discord":
        h = re.sub(r"^(discord\.gg/|discord\.com/invite/)", "", h).split("/")[0]
    elif platform == "snapchat":
        h = re.sub(r"^snapchat\.com/", "", h); h = re.sub(r"^add/", "", h).split("/")[0]
    elif platform == "gettr":
        h = re.sub(r"^gettr\.com/", "", h); h = re.sub(r"^user/", "", h).split("/")[0]
    elif platform == "bip":
        h = re.sub(r"^channels\.bip\.ai/", "", h); h = re.sub(r"^join/", "", h).split("/")[0]
    elif platform == "bluesky":
        h = re.sub(r"^bsky\.app/", "", h); h = re.sub(r"^profile/", "", h).split("/")[0]
    elif platform == "website":
        h = h.split("/")[0].split("?")[0]
    elif platform == "taplink":
        h = h.split("?")[0].rstrip("/")
    else:
        h = h.split("/")[0].split("?")[0]
    return h.rstrip("/")


HOST_RULES = [
    (r"(^|\.)(x|twitter)\.com$", "x"), (r"(^|\.)instagram\.com$", "instagram"), (r"(^|\.)twitch\.tv$", "twitch"),
    (r"^(t\.me|telegram\.me)$", "telegram"), (r"(^|\.)youtube\.com$", "youtube"), (r"(^|\.)tiktok\.com$", "tiktok"),
    (r"(^|\.)kick\.com$", "kick"), (r"(^|\.)github\.com$", "github"), (r"^bsky\.app$", "bluesky"),
    (r"(^|\.)facebook\.com$", "facebook"), (r"(^|\.)vk\.com$", "vk"), (r"(^|\.)snapchat\.com$", "snapchat"),
    (r"(^|\.)kwai\.com$", "kwai"), (r"(^|\.)truthsocial\.com$", "truth_social"), (r"(^|\.)gettr\.com$", "gettr"),
    (r"(^|\.)linkedin\.com$", "linkedin"), (r"(^|\.)bip\.ai$", "bip"), (r"(^|\.)(nsosyal\.com|teknofest\.app)$", "nsosyal"),
    (r"^(discord\.gg|discord\.com)$", "discord"), (r"^linktr\.ee$", "linktree"), (r"^links\.varlamov\.ru$", "taplink"),
    (r"(^|\.)patreon\.com$", "patreon"),
]


def url_to_target(url):
    """Return (platform, normalized handle) for a declared/derived URL."""
    if not url:
        return None, None
    if url.strip().lower().startswith("alias:"):
        return "alias", norm_handle("alias", url.strip()[6:])
    u = strip_wayback(url.strip())
    if not re.match(r"^https?://", u, re.I):
        u = "https://" + u
    p = urlparse(u)
    host = (p.hostname or "").lower()
    host = re.sub(r"^(www|m|mobile)\.", "", host)
    path = p.path.strip("/")
    for rx, plat in HOST_RULES:
        if re.search(rx, host):
            if plat == "taplink":
                return plat, norm_handle(plat, host + "/" + path)
            if plat == "kick" and path.startswith("api/v2/channels/"):
                path = path[len("api/v2/channels/"):]
            return plat, norm_handle(plat, path or host)
    return "website", norm_handle("website", host)


def strip_wayback(u):
    m = re.match(r"^https?://web\.archive\.org/web/\d+(?:[a-z_]+)?/(.*)$", u or "", re.I)
    return m.group(1) if m else (u or "")


def norm_url(u):
    u = strip_wayback((u or "").strip())
    u = re.sub(r"^https?://", "", u, flags=re.I)
    u = re.sub(r"^www\.", "", u, flags=re.I)
    u = u.split("#")[0].split("?")[0]
    return u.rstrip("/").lower()


def canon(s):
    return re.sub(r"\s+", " ", html.unescape(str(s or ""))).strip().lower()


_raw_cache = {}


def read_raw(repo, path):
    """Read one gzipped/plain raw file as canonical text. Several ';'-joined paths are concatenated
    (e.g. a page plus the saved redirect-hop record that reveals a shortcut link's destination)."""
    if not path:
        return None
    if ";" in path:
        parts = [read_raw(repo, x.strip()) for x in path.split(";") if x.strip()]
        parts = [x for x in parts if x]
        return "\n".join(parts) if parts else None
    p = path if os.path.isabs(path) else os.path.join(repo, path)
    if p in _raw_cache:
        return _raw_cache[p]
    if not os.path.exists(p):
        _raw_cache[p] = None
        return None
    data = open(p, "rb").read()
    if data[:2] == b"\x1f\x8b":
        try:
            data = gzip.decompress(data)
        except OSError:
            pass
    text = data.decode("utf-8", "ignore")
    stripped = text.lstrip()
    if stripped[:1] in "{[":
        try:
            text = text + "\n" + json.dumps(json.loads(stripped), ensure_ascii=False)
        except Exception:
            pass
    # JSON embedded in HTML (JSON-LD, ytInitialData, __UNIVERSAL_DATA__) keeps its escapes: decode them too
    text = text.replace("\\/", "/")
    text = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1), 16)), text)
    text = text.replace("\\n", " ").replace("\\r", " ").replace("\\t", " ").replace('\\"', '"')
    text = canon(text)
    _raw_cache[p] = text
    return text


def present(row, field):
    if field == "posts":
        return row.get("_posts", 0) >= 1
    v = row.get(field)
    if v is None:
        return False
    if isinstance(v, str):
        s = v.strip()
        if s == "":
            return False
        if field in ("raw_json", "declared_links_json") and s in ("{}", "[]", "null"):
            return False
    return True


# ----------------------------------------------------------------------------- main
def load_db(db_path):
    if not os.path.exists(db_path):
        return None, [], [], {}
    con = sqlite3.connect(db_path)
    con.row_factory = sqlite3.Row
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    profiles = [dict(r) for r in con.execute("SELECT * FROM profile")] if "profile" in tables else []
    links = [dict(r) for r in con.execute("SELECT * FROM link")] if "link" in tables else []
    posts = {}
    if "post" in tables:
        for r in con.execute("SELECT profile_id, COUNT(*) c FROM post GROUP BY profile_id"):
            posts[r[0]] = r[1]
    for p in profiles:
        p["_posts"] = posts.get(p["profile_id"], 0)
    return con, profiles, links, posts


def main():
    ap = argparse.ArgumentParser()
    here = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--repo", default=os.path.dirname(here))
    ap.add_argument("--db")
    ap.add_argument("--targets")
    ap.add_argument("--validation", help="validator overlay JSON: {cells:{key:{status}}, edges:{key:{status}}, mismatch_profile_ids:[], bad_link_ids:[]}")
    ap.add_argument("--json", help="write full result here")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args()
    repo = a.repo
    db_path = a.db or os.path.join(repo, "data", "personas.sqlite")
    targets = yaml.safe_load(open(a.targets or os.path.join(repo, "targets.yaml")))
    overlay = json.load(open(a.validation)) if a.validation and os.path.exists(a.validation) else {"cells": {}, "edges": {}}
    con, profiles, links, _ = load_db(db_path)

    # index profiles
    by_plat = {}
    for p in profiles:
        by_plat.setdefault(p["platform"], []).append(p)

    def resolve(platform, handle, tprof):
        norms = {norm_handle(platform, handle)} | {norm_handle(platform, x) for x in (tprof or {}).get("aliases", [])}
        uid = (tprof or {}).get("platform_user_id")
        rows = [p for p in by_plat.get(platform, [])
                if norm_handle(platform, p["handle_normalized"]) in norms or norm_handle(platform, p["handle"]) in norms
                or (uid and p.get("platform_user_id") == uid)]
        return rows, norms | ({str(uid).lower()} if uid else set())

    cells, edges = [], []
    for person in targets["people"]:
        tprofs = {f"{pr['platform']}/{pr['handle']}": pr for pr in person["profiles"]}
        for pr in person["profiles"]:
            if pr.get("leaf"):
                continue
            key = f"{pr['platform']}/{pr['handle']}"
            rows, _ = resolve(pr["platform"], pr["handle"], pr)
            weight = 1.0 if pr["platform"] in CORE else WEIGHT_OTHER
            req = REQUIRED.get(pr["platform"], COMMON)
            if str(person.get("cohort", "")).startswith("cyber"):   # DATA-STANDARD §8: avatar images are not cached for the cyber cohort
                req = [f for f in req if f not in ("avatar_path", "avatar_sha256", "avatar_phash")]
            row = rows[0] if rows else None
            if row and row.get("visibility") == "not_collected":
                row = None
            if row and row["profile_id"] in set(overlay.get("mismatch_profile_ids", [])):
                row = None
            missing = [f for f in req if not (row and present(row, f))]
            frac = (len(req) - len(missing)) / len(req) if row else 0.0
            ov = overlay.get("cells", {}).get(key, {}).get("status")
            if ov == "mismatch":
                frac = 0.0
            cells.append({"key": key, "person": person["slug"], "platform": pr["platform"], "weight": weight,
                          "found": bool(row), "required": len(req), "missing": missing, "score": round(frac, 4),
                          "overlay": ov, "source_method": row.get("source_method") if row else None,
                          "visibility": row.get("visibility") if row else None})
        for l in person.get("declared_links", []):
            fplat, fh = l["from"].split("/", 1)
            tplat, th = l["to"].split("/", 1)
            frows, _ = resolve(fplat, fh, tprofs.get(l["from"]))
            trows, tnorms = resolve(tplat, th, tprofs.get(l["to"]))
            fids = {r["profile_id"] for r in frows}
            tids = {r["profile_id"] for r in trows}
            accepted = l.get("accepted") or [l["evidence_url"]]
            key = f"{l['from']}->{l['to']}"
            cand = []
            bad_ids = set(overlay.get("bad_link_ids", []))
            for lk in links:
                if lk["from_profile_id"] not in fids or lk["edge_type"] not in SELF_DECLARED or lk["link_id"] in bad_ids:
                    continue
                hit = (lk.get("to_profile_id") in tids) if tids else False
                if not hit and lk.get("to_platform") == tplat and norm_handle(tplat, lk.get("to_handle_normalized")) in tnorms:
                    hit = True
                if not hit:
                    up, uh = url_to_target(lk.get("to_url"))
                    hit = (up == tplat and uh in tnorms)
                if hit:
                    cand.append(lk)
            best, detail = 0.0, {}
            for lk in cand:
                ev_ok = any(norm_url(lk["evidence_url"]).startswith(norm_url(x)) for x in accepted)
                raw = read_raw(repo, lk.get("evidence_raw_path"))
                snip = canon(lk.get("evidence_snippet"))
                snip_ok = bool(raw) and len(snip) >= 8 and snip in raw
                handle_ok = bool(raw) and any(n in raw for n in tnorms if len(n) >= 3)
                s = 1.0 if (ev_ok and snip_ok and handle_ok) else 0.5
                if s > best:
                    best, detail = s, {"link_id": lk["link_id"], "edge_type": lk["edge_type"], "evidence_url_ok": ev_ok,
                                       "snippet_in_raw": snip_ok, "handle_in_raw": handle_ok, "raw_found": bool(raw)}
            ov = overlay.get("edges", {}).get(key, {}).get("status")
            if ov == "bad":
                best = 0.0
            edges.append({"key": key, "person": person["slug"], "expected_type": l["edge_type"], "found": bool(cand),
                          "score": best, "overlay": ov, **detail})

    wsum = sum(c["weight"] for c in cells)
    coverage = sum(c["weight"] * c["score"] for c in cells) / wsum if wsum else 0.0
    edge_recall = sum(e["score"] for e in edges) / len(edges) if edges else 0.0
    score = 0.6 * coverage + 0.4 * edge_recall
    fetched = [c for c in cells if c["found"]]
    sanctioned = sum(1 for c in fetched if (c["source_method"] or "").split("+")[0] in SANCTIONED)
    by_platform = {}
    for c in cells:
        b = by_platform.setdefault(c["platform"], {"cells": 0, "found": 0, "sum": 0.0})
        b["cells"] += 1; b["found"] += int(c["found"]); b["sum"] += c["score"]
    for b in by_platform.values():
        b["coverage"] = round(b.pop("sum") / b["cells"], 3)
    extra_links = [lk for lk in links if lk["edge_type"] not in SELF_DECLARED]
    result = {
        "db": db_path, "db_exists": con is not None,
        "score": round(score, 4), "coverage": round(coverage, 4), "edge_recall": round(edge_recall, 4),
        "cells_total": len(cells), "cells_found": len(fetched),
        "edges_expected": len(edges), "edges_found": sum(1 for e in edges if e["found"]),
        "edges_full_credit": sum(1 for e in edges if e["score"] == 1.0),
        "heuristic_edges_in_db": len(extra_links), "self_declared_edges_in_db": len(links) - len(extra_links),
        "sanctioned_share": round(sanctioned / len(fetched), 3) if fetched else None,
        "by_platform": by_platform, "cells": cells, "edges": edges,
    }
    if a.json:
        os.makedirs(os.path.dirname(os.path.abspath(a.json)), exist_ok=True)
        json.dump(result, open(a.json, "w"), indent=1, ensure_ascii=False)
    print(f"SCORE {result['score']:.4f}  coverage {coverage:.4f} ({len(fetched)}/{len(cells)} cells found)  "
          f"edge_recall {edge_recall:.4f} ({result['edges_found']}/{len(edges)} found, {result['edges_full_credit']} full credit)  "
          f"sanctioned_share {result['sanctioned_share']}")
    for plat, b in sorted(by_platform.items()):
        print(f"  {plat:10s} cells {b['found']}/{b['cells']}  coverage {b['coverage']:.3f}")
    if a.verbose:
        for c in cells:
            if c["score"] < 1.0:
                print(f"  cell {c['key']:45s} {c['score']:.2f} missing={','.join(c['missing'])}" + (f" overlay={c['overlay']}" if c["overlay"] else ""))
        for e in edges:
            if e["score"] < 1.0:
                why = "no row" if not e["found"] else ",".join(k for k in ("evidence_url_ok", "snippet_in_raw", "handle_in_raw") if not e.get(k))
                print(f"  edge {e['key']:70s} {e['score']:.1f} {why}" + (f" overlay={e['overlay']}" if e["overlay"] else ""))
    return 0


if __name__ == "__main__":
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    sys.exit(main())
