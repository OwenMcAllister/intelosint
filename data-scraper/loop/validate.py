#!/usr/bin/env python3
"""
Deterministic validator checks for ONE candidate commit of branch collector.  Validator-owned.
See README.md.  Everything here is mechanical; the validator reads the summary,
decides, then runs record_verdict.py.

usage: validate.py --candidate <sha> [--main DIR] [--state DIR] [--sample 4] [--no-network] [--out JSON]

Checks
 A  protected files: nothing under targets.yaml, loop/, db/schema.sql, docs/DATA-STANDARD.md, docs/loop/ changed since the fork point
 B  isolated checkout of the candidate (git worktree, removed afterwards)
 C  sqlite integrity_check + foreign_key_check + required tables
 D  provenance: every fetched profile has an existing raw blob, source_url, ISO fetched_at, known source_method
 E  raw consistency: display_name / handle (or platform_user_id) / follower_count literally present in the raw blob
 F  edges: self-declared link rows have evidence_raw_path, snippet-in-raw, target-handle-in-raw, confidence in band, non-leaf origin
 G  request-log audit on logs added in this candidate: >=0.9 s between hits on one host, no duplicate URL per run,
    GET/HEAD only (POST only to an allow-list), no login-wall URLs, instagram.com only via /embed/, one x.com page per handle per run
 H  network sample: N fetched cells chosen by seed=candidate; fresh GET of source_url must contain the handle / display name
 I  score: raw and adjusted (overlay = mismatching cells and bad edges zeroed)
Verdict: accept unless A or C fails, any cell is a mismatch, any edge is bad, or any request-log violation.
"""
import argparse, datetime as dt, hashlib, json, os, random, re, shutil, sqlite3, subprocess, sys, time
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import score as S  # noqa: E402  (validator-owned module from the MAIN checkout)

MAIN_DEFAULT = "/root/projects/COMP 426 Final Project"
STATE_DEFAULT = "/root/projects/comp426-osint-loop"
PROTECTED = ("targets.yaml", "loop/", "db/schema.sql", "docs/DATA-STANDARD.md", "docs/loop/", "research/")
REQUIRED_TABLES = {"person", "profile", "link", "post", "run"}
SOURCE_METHODS = {
    "x_ssr_html", "x_guest_graphql", "x_openapi_guest", "x_api_v2_paid", "x_syndication", "x_oembed",
    "ig_embed", "ig_wayback_inline_json", "ig_business_discovery", "threads_html",
    "twitch_jsonld", "twitch_gql_public", "twitch_helix", "twitch_playwright_about",
    "tme_preview", "tme_feed", "tme_post_embed", "tg_bot_api", "fragment_html",
    "yt_about_html", "yt_dlp", "yt_data_api", "yt_oembed", "yt_rss",
    "tiktok_html", "tiktok_oembed", "github_rest", "bsky_appview", "bsky_dns_plc", "mastodon_rest", "mastodon_webfinger",
    "steam_xml", "discord_invite", "kick_api_v2", "linktree_nextdata", "linktree_manual", "taplink_html",
    "hub_website_html", "wayback_snapshot", "declared_only", "manual", "official_record_html",
}
CONF_BANDS = {"platform_verified_link": (0.9, 1.0), "official_attribution": (0.85, 1.0), "about_panel": (0.7, 0.95), "self_declared_website_field": (0.7, 0.95),
              "self_declared_bio_url": (0.6, 0.9), "hub_website": (0.6, 0.9), "linktree": (0.6, 0.85), "post_link": (0.4, 0.7),
              "same_external_url": (0.0, 0.6), "same_avatar_phash": (0.0, 0.5), "same_handle": (0.0, 0.4), "same_display_name": (0.0, 0.3)}
POST_ALLOWED_HOSTS = {"gql.twitch.tv", "id.twitch.tv", "oauth2.googleapis.com"}
FORBIDDEN_URL_PATTERNS = ("accounts/login", "/i/flow/login", "login?", "/login/", "logout", "/accounts/", "sessionid", "i.instagram.com", "web.telegram.org", "/api/v1/users/web_profile_info")
NETWORK_SKIP_HOSTS = {"gql.twitch.tv", "api.x.com", "linktr.ee", "web.archive.org", "api.twitch.tv", "www.googleapis.com", "api.telegram.org", "www.threads.com", "threads.com", "threads.net"}
CHROME_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
API_UA = "COMP426-OSINT-PoC/0.1 (UNC student project; public metadata only; validator)"


def sh(args, cwd=None, check=False):
    p = subprocess.run(args, cwd=cwd, capture_output=True, text=True)
    if check and p.returncode != 0:
        raise RuntimeError(f"{' '.join(args)} failed: {p.stderr.strip()}")
    return p.returncode, (p.stdout or "").strip(), (p.stderr or "").strip()


def count_variants(n):
    out = set()
    try:
        n = int(n)
    except Exception:
        return out
    out |= {str(n), f"{n:,}", f"{n:,}".replace(",", " "), f"{n:,}".replace(",", ".")}
    if n >= 1000:
        k = n / 1000
        out |= {f"{k:.1f}k", f"{k:.0f}k", f"{k:.2f}k", f"{k:.1f}к", f"{k:.0f}к", f"{k:.1f} тыс", f"{k:.0f} тыс", f"{k:.1f}k".replace(".0k", "k")}
    if n >= 1_000_000:
        m = n / 1_000_000
        out |= {f"{m:.1f}m", f"{m:.2f}m", f"{m:.0f}m", f"{m:.1f} млн", f"{m:.2f} млн", f"{m:.1f}m".replace(".0m", "m")}
    return {v.lower() for v in out}


def read_raw_multi(repo, paths):
    """raw_blob_path may hold several ';'-separated paths (e.g. embed + threads)."""
    texts = []
    for p in (paths or "").split(";"):
        p = p.strip()
        if not p:
            continue
        t = S.read_raw(repo, p)
        if t:
            texts.append(t)
    return "\n".join(texts) if texts else None


def iso_ok(s):
    try:
        dt.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        return True
    except Exception:
        return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--candidate", required=True)
    ap.add_argument("--main", default=MAIN_DEFAULT)
    ap.add_argument("--state", default=STATE_DEFAULT)
    ap.add_argument("--sample", type=int, default=4)
    ap.add_argument("--no-network", action="store_true")
    ap.add_argument("--out")
    a = ap.parse_args()
    MAIN, STATE = a.main, a.state
    sha = sh(["git", "-C", MAIN, "rev-parse", a.candidate])[1]
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        print(f"FATAL: cannot resolve candidate {a.candidate}")
        return 2
    sha7 = sha[:7]
    res = {"candidate": sha, "started_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
           "checks": {}, "rejections": [], "warnings": [], "cells": [], "edges": [], "network": [], "request_logs": []}
    rej, warn = res["rejections"], res["warnings"]

    # ---- A protected files
    base = sh(["git", "-C", MAIN, "merge-base", "main", sha])[1]
    changed = sh(["git", "-C", MAIN, "diff", "--name-only", base, sha])[1].splitlines()
    res["changed_files"] = changed
    bad = [f for f in changed if any(f == p or f.startswith(p) for p in PROTECTED)]
    res["checks"]["protected_files"] = {"ok": not bad, "touched": bad, "fork_point": base}
    if bad:
        rej.append(f"protected files changed by the collector: {', '.join(bad)} (only the validator edits these; revert them on collector)")

    # ---- B isolated checkout
    wt = f"/tmp/osint-validate-{sha7}"
    if os.path.exists(wt):
        sh(["git", "-C", MAIN, "worktree", "remove", "--force", wt]); shutil.rmtree(wt, ignore_errors=True)
    code, _, err = sh(["git", "-C", MAIN, "worktree", "add", "--detach", wt, sha])
    if code != 0:
        print("FATAL: worktree add failed:", err)
        return 2
    try:
        db_path = os.path.join(wt, "data", "personas.sqlite")
        # ---- C sqlite
        if not os.path.exists(db_path):
            res["checks"]["sqlite"] = {"ok": False, "error": "data/personas.sqlite missing in candidate"}
            rej.append("data/personas.sqlite is not committed in the candidate")
            profiles, links, posts_by_profile = [], [], {}
        else:
            con = sqlite3.connect(db_path); con.row_factory = sqlite3.Row
            integ = con.execute("PRAGMA integrity_check").fetchone()[0]
            fk = con.execute("PRAGMA foreign_key_check").fetchall()
            tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            missing_t = sorted(REQUIRED_TABLES - tables)
            ok = integ == "ok" and not fk and not missing_t
            res["checks"]["sqlite"] = {"ok": ok, "integrity": integ, "fk_violations": len(fk), "missing_tables": missing_t}
            if not ok:
                rej.append(f"sqlite: integrity={integ}, fk_violations={len(fk)}, missing_tables={missing_t}")
            profiles = [dict(r) for r in con.execute("SELECT * FROM profile")] if "profile" in tables else []
            links = [dict(r) for r in con.execute("SELECT * FROM link")] if "link" in tables else []
            posts_by_profile = {}
            if "post" in tables:
                for r in con.execute("SELECT profile_id, COUNT(*) FROM post GROUP BY profile_id"):
                    posts_by_profile[r[0]] = r[1]
        prof_by_id = {p["profile_id"]: p for p in profiles}

        # ---- C2 person labels: legal status only on cyber cohorts, and always sourced; must match targets.yaml exactly
        try:
            import yaml
            tgt = {t["slug"]: t for t in yaml.safe_load(open(os.path.join(MAIN, "targets.yaml")))["people"]}
            pcols = {r[1] for r in con.execute("PRAGMA table_info(person)")}
            if "cohort" in pcols:
                for r in con.execute("SELECT slug, cohort, legal_status, legal_status_source_url FROM person"):
                    t = tgt.get(r["slug"])
                    if t is None:
                        rej.append(f"person {r['slug']} is not in targets.yaml (the collector must never add people)"); continue
                    want_cohort = t.get("cohort", "public_figure")
                    if (r["cohort"] or "public_figure") != want_cohort:
                        rej.append(f"person {r['slug']}: cohort {r['cohort']!r} differs from targets.yaml {want_cohort!r}")
                    if (r["legal_status"] or None) != (t.get("legal_status") or None):
                        rej.append(f"person {r['slug']}: legal_status {r['legal_status']!r} differs from targets.yaml {t.get('legal_status')!r} (copy it verbatim; never infer or upgrade a status)")
                    if r["legal_status"] and not r["legal_status_source_url"]:
                        rej.append(f"person {r['slug']}: legal_status without legal_status_source_url")
            elif any(t.get("cohort") for t in tgt.values()) and any(p["platform"] in ("official_record", "alias") for p in profiles):
                rej.append("cyber-cohort rows exist but person.cohort column is missing: apply db/migrations/002_cyber_cohort.sql")
        except Exception as ex:
            warn.append(f"person label check skipped: {ex}")

        # ---- D/E provenance + raw consistency
        mismatch_ids = []
        for p in profiles:
            if p.get("visibility") == "not_collected":
                continue
            key = f"{p['platform']}/{p['handle']}"
            notes = []
            status = "ok"
            if p.get("source_method") not in SOURCE_METHODS and not all(x in SOURCE_METHODS for x in str(p.get("source_method", "")).split("+")):
                notes.append(f"unknown source_method {p.get('source_method')!r}")
            if not iso_ok(p.get("fetched_at")):
                notes.append("fetched_at not ISO-8601")
            if not p.get("source_url"):
                notes.append("source_url empty")
            raw = read_raw_multi(wt, p.get("raw_blob_path"))
            if raw is None:
                status = "mismatch"; notes.append(f"raw blob missing: {p.get('raw_blob_path')!r}")
            else:
                hn = S.norm_handle(p["platform"], p.get("handle_normalized") or p.get("handle"))
                uid = str(p.get("platform_user_id") or "").lower()
                dn = S.canon(p.get("display_name"))
                handle_in = (len(hn) >= 3 and hn in raw) or (len(uid) >= 4 and uid in raw)
                name_in = bool(dn) and dn in raw
                if not handle_in and not name_in:
                    status = "mismatch"; notes.append("neither handle/platform_user_id nor display_name found in raw blob")
                elif dn and not name_in:
                    status = "soft"; notes.append("display_name not found in raw blob")
                fc = p.get("follower_count")
                if fc is not None and p["platform"] not in ("website", "linktree", "taplink"):
                    if not any(v in raw for v in count_variants(fc)):
                        if status == "ok":
                            status = "soft"
                        notes.append(f"follower_count {fc} not found in raw blob (any common formatting)")
                bio = S.canon(p.get("bio"))
                if bio and len(bio) >= 12 and bio[:40] not in raw:
                    if status == "ok":
                        status = "soft"
                    notes.append("bio prefix not found in raw blob")
            if (p.get("avatar_path") and not os.path.exists(os.path.join(wt, p["avatar_path"]))):
                notes.append(f"avatar_path missing on disk: {p['avatar_path']}")
                if status == "ok":
                    status = "soft"
            if status == "mismatch":
                mismatch_ids.append(p["profile_id"])
                rej.append(f"profile {key} (id {p['profile_id']}): {'; '.join(notes)}")
            elif notes:
                warn.append(f"profile {key}: {'; '.join(notes)}")
            res["cells"].append({"profile_id": p["profile_id"], "key": key, "status": status, "notes": notes,
                                 "source_method": p.get("source_method"), "posts": posts_by_profile.get(p["profile_id"], 0)})

        # ---- F edges
        bad_link_ids = []
        for lk in links:
            fp = prof_by_id.get(lk["from_profile_id"])
            fkey = f"{fp['platform']}/{fp['handle']}" if fp else f"profile#{lk['from_profile_id']}"
            key = f"{fkey} -> {lk['to_url']}"
            notes, status = [], "ok"
            lo, hi = CONF_BANDS.get(lk["edge_type"], (0, 1))
            if not (lo <= float(lk["confidence"]) <= hi):
                notes.append(f"confidence {lk['confidence']} outside band {lo}-{hi} for {lk['edge_type']}")
            if lk["edge_type"] in S.SELF_DECLARED:
                if fp and fp.get("visibility") == "not_collected":
                    status = "bad"; notes.append("declared from a leaf (not_collected) profile")
                raw = S.read_raw(wt, lk.get("evidence_raw_path"))
                if raw is None:
                    status = "bad"; notes.append(f"evidence_raw_path missing: {lk.get('evidence_raw_path')!r}")
                else:
                    snip = S.canon(lk.get("evidence_snippet"))
                    if len(snip) < 8 or snip not in raw:
                        status = "bad"; notes.append("evidence_snippet not found verbatim in evidence raw file")
                    tplat, th = S.url_to_target(lk.get("to_url"))
                    th2 = S.norm_handle(lk.get("to_platform") or tplat, lk.get("to_handle_normalized") or th)
                    if not any(len(h) >= 3 and h in raw for h in {th, th2} if h):
                        status = "bad"; notes.append(f"target handle {th!r} not found in evidence raw file")
                if lk.get("evidence_url") and fp and S.norm_url(lk["evidence_url"]).split("/")[0] not in S.norm_url(fp.get("source_url") or "") \
                        and S.norm_url(lk["evidence_url"]).split("/")[0] not in ("gql.twitch.tv", "api.x.com", "kick.com", "web.archive.org"):
                    # evidence page host should be the declaring profile's own page (or its API host)
                    if S.norm_url(lk["evidence_url"]).split("/")[0] != S.norm_url(fp.get("canonical_url") or "").split("/")[0]:
                        notes.append("evidence_url host differs from the declaring profile's host")
            else:
                if lk["edge_type"] == "same_avatar_phash":
                    tp = prof_by_id.get(lk.get("to_profile_id"))
                    try:
                        d = bin(int(fp["avatar_phash"], 16) ^ int(tp["avatar_phash"], 16)).count("1") if fp and tp and fp.get("avatar_phash") and tp.get("avatar_phash") else None
                    except Exception:
                        d = None
                    if d is None or d > 8:
                        status = "bad"; notes.append(f"same_avatar_phash with hamming distance {d} (must be <= 8, both hashes present)")
            if status == "bad":
                bad_link_ids.append(lk["link_id"])
                rej.append(f"link {lk['link_id']} {key} [{lk['edge_type']}]: {'; '.join(notes)}")
            elif notes:
                warn.append(f"link {lk['link_id']} {key}: {'; '.join(notes)}")
            res["edges"].append({"link_id": lk["link_id"], "key": key, "edge_type": lk["edge_type"], "status": status, "notes": notes})

        # ---- G request logs
        req_files = [f for f in changed if f.startswith("data/requests/") and f.endswith(".jsonl")]
        data_changed = any(f.startswith("data/") and not f.startswith("data/requests/") for f in changed)
        if data_changed and not req_files:
            rej.append("data/ changed but no data/requests/*.jsonl was added or changed in this candidate (every run must log its requests)")
        for f in req_files:
            path = os.path.join(wt, f)
            if not os.path.exists(path):
                continue
            rows = []
            for line in open(path, encoding="utf-8", errors="ignore"):
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except Exception:
                    warn.append(f"{f}: unparsable line")
            live = [r for r in rows if not r.get("from_cache")]
            viol = []
            by_host, seen, xpages = {}, {}, {}
            for r in live:
                url = str(r.get("url", "")); u = url.lower()
                host = (r.get("host") or urlparse(url).hostname or "").lower()
                m = str(r.get("method", "GET")).upper()
                if m not in ("GET", "HEAD") and not (m == "POST" and host in POST_ALLOWED_HOSTS):
                    viol.append(f"{m} {url}")
                pats = [x for x in FORBIDDEN_URL_PATTERNS if not (x == "/accounts/" and "/api/v1/accounts/" in u and not host.endswith("instagram.com"))]
                if any(pat in u for pat in pats):  # Mastodon's public /api/v1/accounts/ REST route is allowed
                    viol.append(f"forbidden URL pattern: {url}")
                if (host == "instagram.com" or host.endswith(".instagram.com")) and "/embed" not in u and "oembed" not in u:  # CDN hosts (cdninstagram.com) are fine
                    viol.append(f"instagram.com outside /embed/: {url}")
                try:
                    ts = dt.datetime.fromisoformat(str(r.get("ts")).replace("Z", "+00:00")).timestamp()
                except Exception:
                    ts = None
                    viol.append(f"bad ts on {url}")
                by_host.setdefault(host, []).append(ts)
                k = (m, url)  # exact URL: pagination variants (?before=, ?cursor=) are distinct fetches, not duplicates
                seen[k] = seen.get(k, 0) + 1
                if host in ("x.com", "www.x.com", "twitter.com") and m == "GET":
                    seg = urlparse(url).path.strip("/").split("/")
                    if len(seg) == 1 and seg[0]:
                        xpages[seg[0].lower()] = xpages.get(seg[0].lower(), 0) + 1
            for host, tss in by_host.items():
                tss = sorted(t for t in tss if t is not None)
                gaps = [b - a_ for a_, b in zip(tss, tss[1:])]
                fast = [g for g in gaps if g < 0.9]
                if fast:
                    viol.append(f"{host}: {len(fast)} consecutive requests < 0.9 s apart (min {min(fast):.2f} s)")
            dups = [k for k, c in seen.items() if c > 1]
            if dups:
                viol.append(f"{len(dups)} duplicate URL fetches in one run, e.g. {dups[0][1]}")
            for h, c in xpages.items():
                if c > 1:
                    viol.append(f"x.com/{h} page fetched {c} times in one run (max 1)")
            res["request_logs"].append({"file": f, "requests": len(rows), "live": len(live), "violations": viol})
            for v in viol:
                rej.append(f"request log {f}: {v}")

        # ---- H network sample
        if not a.no_network:
            import requests
            cand = [p for p in profiles if p.get("visibility") not in (None, "not_collected")
                    and p.get("source_url") and (urlparse(p["source_url"]).hostname or "").lower() not in NETWORK_SKIP_HOSTS
                    and str(p.get("source_method", "")).split("+")[0] not in ("twitch_helix", "yt_data_api", "tg_bot_api", "x_api_v2_paid")]
            rnd = random.Random(sha)
            sample = rnd.sample(cand, min(a.sample, len(cand))) if cand else []
            for p in sample:
                url = p["source_url"]
                browser = str(p.get("source_method", "")).split("+")[0] not in ("github_rest", "bsky_appview", "mastodon_rest", "kick_api_v2")
                headers = {"User-Agent": CHROME_UA if browser else API_UA, "Accept-Language": "en-US,en;q=0.9"}
                if browser:
                    headers.update({"Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
                                    "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "none", "Upgrade-Insecure-Requests": "1"})
                entry = {"profile_id": p["profile_id"], "key": f"{p['platform']}/{p['handle']}", "url": url}
                try:
                    r = requests.get(url, headers=headers, timeout=25, allow_redirects=True)
                    entry["status"] = r.status_code
                    body = S.canon(r.text.replace("\\/", "/"))
                    try:
                        body += "\n" + S.canon(json.dumps(r.json(), ensure_ascii=False))
                    except Exception:
                        pass
                    hn = S.norm_handle(p["platform"], p.get("handle_normalized") or p.get("handle"))
                    uid = str(p.get("platform_user_id") or "").lower()
                    dn = S.canon(p.get("display_name"))
                    h_in = (len(hn) >= 3 and hn in body) or (len(uid) >= 4 and uid in body)
                    n_in = bool(dn) and dn in body
                    if r.status_code != 200:
                        entry["result"] = "unchecked"
                    elif h_in or n_in:
                        entry["result"] = "ok"
                    else:
                        entry["result"] = "stale_or_mismatch"
                        rej.append(f"network sample {entry['key']}: fresh GET {url} returned 200 but contains neither the handle nor the display name (stored raw may be fabricated or stale)")
                except Exception as ex:
                    entry["status"] = None; entry["result"] = "unchecked"; entry["error"] = str(ex)[:200]
                res["network"].append(entry)
                time.sleep(1.1)

        # ---- I score raw + adjusted
        os.makedirs(os.path.join(STATE, "runs"), exist_ok=True)
        overlay_path = os.path.join(STATE, "runs", f"overlay-{sha7}.json")
        json.dump({"mismatch_profile_ids": mismatch_ids, "bad_link_ids": bad_link_ids, "candidate": sha}, open(overlay_path, "w"), indent=1)
        score_py = os.path.join(MAIN, "loop", "score.py")
        py = sys.executable
        raw_out = os.path.join(STATE, "runs", f"score-raw-{sha7}.json")
        adj_out = os.path.join(STATE, "runs", f"score-adjusted-{sha7}.json")
        sh([py, score_py, "--repo", wt, "--json", raw_out])
        sh([py, score_py, "--repo", wt, "--validation", overlay_path, "--json", adj_out])
        raw_s = json.load(open(raw_out)) if os.path.exists(raw_out) else {}
        adj_s = json.load(open(adj_out)) if os.path.exists(adj_out) else {}
        res["raw_score"] = raw_s.get("score"); res["adjusted_score"] = adj_s.get("score")
        res["score_detail"] = {k: adj_s.get(k) for k in ("coverage", "edge_recall", "cells_found", "cells_total", "edges_found", "edges_expected", "edges_full_credit", "sanctioned_share", "by_platform")}
        res["overlay_path"] = overlay_path
    finally:
        sh(["git", "-C", MAIN, "worktree", "remove", "--force", wt])
        shutil.rmtree(wt, ignore_errors=True)

    res["verdict"] = "reject" if rej else "accept"
    res["finished_at"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    out = a.out or os.path.join(STATE, "runs", f"validate-{dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')}-{sha7}.json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    json.dump(res, open(out, "w"), indent=1, ensure_ascii=False)
    print(f"VERDICT {res['verdict'].upper()}  candidate {sha7}  raw_score {res.get('raw_score')}  adjusted_score {res.get('adjusted_score')}")
    d = res.get("score_detail", {})
    print(f"  coverage {d.get('coverage')} ({d.get('cells_found')}/{d.get('cells_total')} cells)  edge_recall {d.get('edge_recall')} ({d.get('edges_found')}/{d.get('edges_expected')} found, {d.get('edges_full_credit')} full)  sanctioned_share {d.get('sanctioned_share')}")
    cs = [c["status"] for c in res["cells"]]
    print(f"  cells checked {len(cs)}: ok {cs.count('ok')} soft {cs.count('soft')} mismatch {cs.count('mismatch')} | edges checked {len(res['edges'])}: bad {sum(1 for e in res['edges'] if e['status']=='bad')} | network sample {[(n['key'], n.get('status'), n['result']) for n in res['network']]}")
    print(f"  protected_files ok={res['checks'].get('protected_files', {}).get('ok')}  sqlite ok={res['checks'].get('sqlite', {}).get('ok')}  request_logs {[(r['file'], r['live'], len(r['violations'])) for r in res['request_logs']]}")
    if rej:
        print(f"  REJECTIONS ({len(rej)}):")
        for r_ in rej[:25]:
            print("   -", r_)
        if len(rej) > 25:
            print(f"   ... {len(rej) - 25} more in {out}")
    if warn:
        print(f"  warnings: {len(warn)} (see {out})")
    print(f"  result file: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
