import argparse
import json
import subprocess
from importlib import import_module
from importlib.util import find_spec

from requests import RequestException
from dotenv import load_dotenv
from . import targets
from .db import connect, now, upsert
from .export import export
from .http import Http, PlatformBlocked


def run(conn, args, people):
    available = {t["platform"] for p in people for t in p["profiles"] if not t.get("leaf")}
    selected = set(args.platform or available)
    if selected - available:
        raise ValueError("Unknown or leaf-only platform")
    if args.person and args.person not in {p["slug"] for p in people}:
        raise ValueError("Unknown person")
    work = [(p, t) for p in people if args.person in (None, p["slug"]) for t in p["profiles"]
            if not t.get("leaf") and t["platform"] in selected]
    if selected == {"official_record"}:
        # Spend a rate-limited archive request on missing evidence first.
        collected = {row["handle"]: row for row in conn.execute(
            "SELECT handle, visibility, declared_links_json FROM profile WHERE platform='official_record'")}
        attributed = {(row["handle"], row["to_handle_normalized"]) for row in conn.execute(
            """SELECT p.handle, l.to_handle_normalized FROM profile p JOIN link l
               ON l.from_profile_id=p.profile_id WHERE p.platform='official_record'
               AND l.edge_type='official_attribution' AND l.to_platform='alias'""")}

        def priority(item):
            handle = item[1]["handle"]
            row = collected.get(handle)
            public = bool(row and row["visibility"] == "public")
            has_links = public and bool(json.loads(row["declared_links_json"] or "[]"))
            missing_alias = any(
                (handle, targets.norm_handle("alias", profile["handle"])) not in attributed
                for profile in item[0]["profiles"] if profile["platform"] == "alias"
            )
            return not missing_alias, public, has_links
        work.sort(key=priority)
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    run_id = conn.execute("""INSERT INTO run(started_at,collector_version,operator,rate_limit_rps,
        profiles_requested,config_json) VALUES (?,?,'collector',?,?,?)""",
        (now(), sha, 1/1.1, len(work), json.dumps(vars(args)))).lastrowid
    conn.commit()
    ctx = Http(run_id, args.refresh)
    ctx.selected_targets = [target for _, target in work]
    ok = 0
    notes = set()
    try:
        for person, target in work:
            platform = target["platform"]
            ctx.cyber_cohort = person.get("cohort", "").startswith("cyber_")
            ctx.restrict_posts = person.get("cohort") in {"cyber_attributed", "cyber_group"}
            module = f"collector.platforms.{platform}"
            if not find_spec(module):
                notes.add(f"{platform}: collector pending")
                continue
            try:
                profile, posts, links = import_module(module).collect(target, ctx)
            except RequestException as error:
                notes.add(f"{platform}/{target['handle']}: {type(error).__name__}")
                continue
            except PlatformBlocked as error:
                notes.add(str(error))
                continue
            with conn:
                person_id = conn.execute("SELECT person_id FROM person WHERE slug=?", (person["slug"],)).fetchone()[0]
                profile.update(person_id=person_id, platform=platform, handle=target["handle"], run_id=run_id,
                               handle_normalized=targets.norm_handle(platform, target["handle"]))
                profile.setdefault("account_kind", target.get("account_kind", person.get("account_kind", "personal")))
                upsert(conn, "profile", ["platform", "handle_normalized"], profile)
                pid = conn.execute("SELECT profile_id FROM profile WHERE platform=? AND handle_normalized=?",
                                   (platform, profile["handle_normalized"])).fetchone()[0]
                if ctx.restrict_posts:
                    conn.execute("DELETE FROM link WHERE from_profile_id=? AND edge_type='post_link'", (pid,))
                    conn.execute("UPDATE post SET text=NULL, outbound_urls_json=NULL, raw_json=NULL, is_pinned=0 WHERE profile_id=?", (pid,))
                    links = [link for link in links if link["edge_type"] != "post_link"]
                    posts = [{k: post[k] for k in ("platform_post_id", "url", "posted_at", "view_count",
                                                    "source_method", "fetched_at") if k in post} for post in posts]
                for post in posts:
                    upsert(conn, "post", ["profile_id", "platform_post_id"], dict(post, profile_id=pid, run_id=run_id))
                for link in links:
                    upsert(conn, "link", ["from_profile_id", "to_url", "edge_type"],
                           dict(link, from_profile_id=pid, run_id=run_id))
                conn.execute("""UPDATE link SET to_profile_id=(SELECT profile_id FROM profile
                    WHERE platform=link.to_platform AND handle_normalized=link.to_handle_normalized)
                    WHERE to_profile_id IS NULL""")
            ok += 1
    finally:
        ctx.session.close()
        status = "ok" if ok == len(work) else "partial" if ok else "failed"
        conn.execute("""UPDATE run SET finished_at=?,status=?,profiles_ok=?,profiles_failed=?,requests_made=?,
                     methods_enabled=?,requests_log_path=?,notes=? WHERE run_id=?""",
                     (now(), status, ok, len(work)-ok, ctx.requests, json.dumps(sorted(ctx.methods)),
                      str(ctx.log), "; ".join(sorted(notes)), run_id))
        conn.commit()
    print(f"Run {run_id}: {ok}/{len(work)} fetch targets collected. " + "; ".join(sorted(notes)))
    return int(ok < len(work))


def intelosint_command(args):
    """Reads SQLite only: the database is opened read-only and no schema script runs."""
    from .intelosint import AVATAR_LIST, FILES, TEARDOWN, ExportError, connect_readonly, export_intelosint
    conn = connect_readonly(args.db)
    try:
        manifest = export_intelosint(conn, args.out, args.handle_mode)
    except ExportError as error:
        print(f"export-intelosint stopped, nothing written: {error}")
        return 1
    finally:
        conn.close()
    for name in FILES:
        rows = ", ".join(f"{count} {table}" for table, count in manifest["files"][name]["rows"].items())
        print(f"{args.out}/{name}: {rows}  (undo: {TEARDOWN[name]})")
    print(f"avatars: {manifest['avatars']['count']} (listed in {AVATAR_LIST})  skipped: {manifest['skipped_counts']}")
    personas, bios = manifest["stats"]["personas"], manifest["stats"]["contacts"]
    print(f"last_seen empty for {sum(personas['last_seen_empty_archive_copy'].values())} archive-copy profiles; "
          f"{bios['personas_changed']} personas had contact details removed from their notes; "
          f"{manifest['stats']['actors']['updated_at_from_created_at']} actors take updated_at from created_at; "
          f"{manifest['stats']['messages']['is_pinned']} pinned messages")
    for note in manifest["notes"]:
        print("note:", note)
    return 0


def main():
    parser = argparse.ArgumentParser(description="COMP 426 public persona collector")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("init-db")
    commands.add_parser("export")
    intel = commands.add_parser("export-intelosint", help="SQL files for the intelosint app's Supabase schema")
    intel.add_argument("--out", default="dist/intelosint")
    intel.add_argument("--handle-mode", choices=["qualified", "raw"], default="qualified")
    intel.add_argument("--db", default="data/personas.sqlite")
    collect = commands.add_parser("run")
    collect.add_argument("--platform", action="append")
    collect.add_argument("--person")
    collect.add_argument("--all", action="store_true", help="Select all targets (the default)")
    collect.add_argument("--refresh", action="store_true", help="Validator-requested cache bypass")
    args = parser.parse_args()
    if args.command == "export-intelosint":
        return intelosint_command(args)
    load_dotenv(".env")
    conn = connect()
    try:
        if args.command == "export":
            export(conn)
            return
        people = targets.load()
        with conn:
            targets.seed(conn, people)
        if args.command == "run":
            return run(conn, args, people)
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
