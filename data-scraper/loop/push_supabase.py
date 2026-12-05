#!/usr/bin/env python3
"""Push the threat-actor load file to the live Supabase database. Runs from cron.

Each run: skip unless the main checkout holds committed, validated data; export to a scratch directory; run
loop/validate_intelosint.py on it (every check must pass); if 01_threat_actors.sql differs from the last pushed copy,
delete the rows of ours that are no longer exported (by their deterministic ids), load the file (one transaction,
idempotent upserts) and confirm every exported id is present. Public figures (file 02) are never pushed.
State and log: /root/projects/comp426-osint-loop/push/ (log.jsonl, last/, STOP halts it). Credentials: .env
(SUPABASE_URL, SUPABASE_DB_PASSWORD); the password is passed to psql through a 0600 env file, never on a command line.
usage: push_supabase.py [--force] [--dry-run]
"""
import argparse, datetime, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time
from dotenv import dotenv_values
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATE = "/root/projects/comp426-osint-loop"; PUSH = STATE + "/push"; FILE = "01_threat_actors.sql"
ORDER = ("messages", "persona_links", "persona_pgp_keys", "personas", "pgp_keys", "threat_actors")
ap = argparse.ArgumentParser(); ap.add_argument("--force", action="store_true"); ap.add_argument("--dry-run", action="store_true")
a = ap.parse_args()
os.makedirs(PUSH, exist_ok=True); os.chdir(REPO)
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
def log(status, **kw):
    rec = dict(ts=now, status=status, **kw)
    open(PUSH + "/log.jsonl", "a").write(json.dumps(rec) + "\n"); print(json.dumps(rec)); sys.exit(0 if status in ("pushed", "nothing-new", "skipped", "dry-run") else 1)
def sh(*cmd, **kw): return subprocess.run(cmd, capture_output=True, text=True, **kw)
if os.path.exists(PUSH + "/STOP"): log("skipped", why="STOP file")
lock = PUSH + "/push.lock"
if os.path.exists(lock) and time.time() - os.path.getmtime(lock) < 1800: log("skipped", why="another push is running")
vlock = STATE + "/locks/validator.lock"
if os.path.exists(vlock) and time.time() - os.path.getmtime(vlock) < 2400: log("skipped", why="validator is working in the main checkout")
if sh("git", "branch", "--show-current").stdout.strip() != "main": log("skipped", why="checkout is not on main")
if sh("git", "status", "--porcelain", "--untracked-files=no").stdout.strip(): log("skipped", why="main checkout has uncommitted tracked changes")
env = dotenv_values(".env"); url, pw = env.get("SUPABASE_URL") or "", env.get("SUPABASE_DB_PASSWORD") or ""
m = re.fullmatch(r"https://([a-z0-9]+)\.supabase\.co/?", url)
if not m or not pw: log("error", why="SUPABASE_URL or SUPABASE_DB_PASSWORD missing in .env")
open(lock, "w").write(now)
tmp = tempfile.mkdtemp(prefix="comp426-push-")
try:
    head = sh("git", "rev-parse", "HEAD").stdout.strip()
    out = tmp + "/out"
    v = sh(sys.executable, "loop/validate_intelosint.py", "--out", out)          # exports into `out`, then checks it
    result = (v.stdout.strip().splitlines() or [""])[-1]
    if v.returncode or not re.fullmatch(r"RESULT: ALL \d+ CHECKS PASS", result):
        open(f"{PUSH}/validate-failed-{now}.log", "w").write(v.stdout + v.stderr); log("error", why="validator did not pass", result=result, commit=head)
    if sh("git", "rev-parse", "HEAD").stdout.strip() != head: log("skipped", why="main moved during validation")
    sha = hashlib.sha256(open(f"{out}/{FILE}", "rb").read()).hexdigest()
    last = PUSH + "/last"
    if not a.force and os.path.exists(f"{last}/{FILE}") and hashlib.sha256(open(f"{last}/{FILE}", "rb").read()).hexdigest() == sha:
        log("nothing-new", commit=head, sha256=sha)
    new = json.load(open(out + "/rows.json"))["files"][FILE]
    old = json.load(open(last + "/rows.json"))["files"][FILE] if os.path.exists(last + "/rows.json") else {t: [] for t in ORDER}
    key = lambda t, r: (r["persona_id"], r["pgp_key_id"]) if t == "persona_pgp_keys" else (r["id"],)
    gone = {t: sorted({key(t, r) for r in old[t]} - {key(t, r) for r in new[t]}) for t in ORDER}
    q = lambda s: "'" + s.replace("'", "''") + "'"
    pre = ["BEGIN;"]
    for t in ORDER:
        for k in gone[t]:
            pre.append(f"DELETE FROM public.persona_pgp_keys WHERE persona_id = {q(k[0])} AND pgp_key_id = {q(k[1])};" if t == "persona_pgp_keys"
                       else f"DELETE FROM public.{t} WHERE id = {q(k[0])};")
    pre.append("COMMIT;")
    check = "SELECT " + ", ".join(f"(SELECT count(*) FROM public.{t} WHERE id IN ({', '.join(q(r['id']) for r in new[t]) or 'NULL'}))" for t in ("threat_actors", "personas", "pgp_keys", "persona_links", "messages")) + ";"
    open(tmp + "/pre.sql", "w").write("\n".join(pre) + "\n"); open(tmp + "/check.sql", "w").write(check + "\n")
    counts = {t: len(new[t]) for t in ORDER}; removed = {t: len(g) for t, g in gone.items() if g}
    if a.dry_run: log("dry-run", commit=head, sha256=sha, rows=counts, removed=removed, validator=result)
    envf = tmp + "/pg.env"; fd = os.open(envf, os.O_WRONLY | os.O_CREAT, 0o600); os.write(fd, f"PGPASSWORD={pw}\n".encode()); os.close(fd)
    def psql(*args):
        return sh("docker", "run", "--rm", "--network", "host", "--env-file", envf, "-v", f"{out}:/dist:ro", "-v", f"{tmp}:/work:ro",
                  "postgres:15-alpine", "psql", f"host=db.{m.group(1)}.supabase.co port=5432 dbname=postgres user=postgres sslmode=require connect_timeout=20",
                  "-v", "ON_ERROR_STOP=1", "-q", "-At", *args)
    if len(pre) > 2:
        r = psql("-f", "/work/pre.sql")
        if r.returncode: log("error", why="removing withdrawn rows failed; nothing was loaded", detail=r.stderr[-400:], commit=head)
    r = psql("-f", f"/dist/{FILE}")
    if r.returncode: log("error", why="load failed; the file is one transaction, so nothing of it was written", detail=r.stderr[-400:], commit=head)
    r = psql("-f", "/work/check.sql")
    want = "|".join(str(counts[t]) for t in ("threat_actors", "personas", "pgp_keys", "persona_links", "messages"))
    if r.returncode or r.stdout.strip() != want: log("error", why="row check after load differs", live=r.stdout.strip(), expected=want, commit=head)
    shutil.rmtree(last, ignore_errors=True); os.makedirs(last)
    for f in (FILE, "rows.json", "manifest.json", "91_teardown_threat_actors.sql"): shutil.copy2(f"{out}/{f}", last)
    log("pushed", commit=head, sha256=sha, rows=counts, removed=removed, validator=result)
finally:
    shutil.rmtree(tmp, ignore_errors=True)
    if os.path.exists(lock): os.remove(lock)
