#!/usr/bin/env python3
"""Intake of scouted threat-actor candidates (validator-owned; run from the main checkout).

For every /root/projects/comp426-osint-loop/scout/candidates/*.yaml that passes scout/check_candidate.py:
append it to targets.yaml (without its `scout:` block), write a pending motivation file when the scout found a
verbatim quote, move the candidate to scout/promoted/, then commit on main, add ONE backlog item for the batch and
remove STATE/STOP so the collector picks it up. Candidates that fail the check move to scout/rejected/ with the reason.
usage: promote_candidates.py [--max 15] [--dry-run]
"""
import argparse, glob, json, os, re, shutil, subprocess, sys, datetime, yaml
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATE = "/root/projects/comp426-osint-loop"; SCOUT = STATE + "/scout"
ap = argparse.ArgumentParser(); ap.add_argument("--max", type=int, default=15); ap.add_argument("--dry-run", action="store_true")
a = ap.parse_args()
os.chdir(REPO)
if subprocess.run(["git", "status", "--porcelain", "--untracked-files=no"], capture_output=True, text=True).stdout.strip():
    sys.exit("main checkout has uncommitted tracked changes; not promoting")
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
done, blocks = [], []
for path in sorted(glob.glob(SCOUT + "/candidates/*.yaml"), key=os.path.getmtime):
    if len(done) >= a.max: break
    r = subprocess.run([sys.executable, SCOUT + "/check_candidate.py", path], capture_output=True, text=True)
    slug = os.path.basename(path)[:-5]
    if r.returncode:
        if not a.dry_run:
            os.makedirs(SCOUT + "/rejected", exist_ok=True); shutil.move(path, f"{SCOUT}/rejected/{slug}.yaml")
            open(f"{SCOUT}/rejected/{slug}.reason.txt", "w").write(r.stdout)
        print("rejected", slug); continue
    c = yaml.safe_load(open(path)); sc = c.pop("scout")
    block = yaml.safe_dump([c], sort_keys=False, allow_unicode=True, width=120)
    blocks.append("\n" + "\n".join("  " + line if line else line for line in block.splitlines()) + "\n")
    m = sc.get("motivation")
    if m and not a.dry_run:
        os.makedirs("data/raw/intelosint/motivation", exist_ok=True); os.makedirs("data/enrichment/pending", exist_ok=True)
        raw = f"data/raw/intelosint/motivation/{slug}__scout.html"; shutil.copy2(sc["raw_path"], raw)
        json.dump([dict(slug=slug, motivation=m["value"], basis=m["basis"], quote=m["quote"],
                        source_url=c["legal_status_source_url"], fetched_url=sc["fetched_url"], raw_path=raw)],
                  open(f"data/enrichment/pending/{slug}.json", "w"), ensure_ascii=False, indent=1)
    done.append((slug, path))
    print("promote", slug)
if a.dry_run or not done:
    print(f"{len(done)} to promote (nothing written)" if a.dry_run else "nothing to promote"); sys.exit(0)
t = open("targets.yaml").read()
n = len(yaml.safe_load(t)["people"]) + len(done)
t = re.sub(r'^updated: .*$', f'updated: "{now[:10]} ({n} subjects; cyber cohort extended by scout intake)"', t, count=1, flags=re.M)
open("targets.yaml", "w").write(t.rstrip("\n") + "\n" + "".join(blocks))
people = yaml.safe_load(open("targets.yaml"))["people"]
assert len(people) == n and len({p["slug"] for p in people}) == n, "targets.yaml would be inconsistent"
slugs = [s for s, _ in done]
subprocess.check_call(["git", "add", "targets.yaml", "data/enrichment", "data/raw/intelosint"])
subprocess.check_call(["git", "commit", "-q", "-m", f"targets: scout intake of {len(slugs)} threat actors ({', '.join(slugs)})"])
os.makedirs(SCOUT + "/promoted", exist_ok=True)
for s, p in done: shutil.move(p, f"{SCOUT}/promoted/{s}.yaml")
b = open(STATE + "/BACKLOG.md").read(); nid = max(map(int, re.findall(r"### DC-(\d+)", b))) + 1
pend = sorted(os.path.basename(f) for f in glob.glob("data/enrichment/pending/*.json") if os.path.basename(f)[:-5] in slugs)
open(STATE + "/BACKLOG.md", "a").write(f"""
### DC-{nid:03d} [P0] [status: open] cyber cohort: collect {len(slugs)} threat actors added by scout intake on {now}
- Goal: read docs/DATA-STANDARD.md §8 first; its limits are absolute. New targets.yaml subjects: {', '.join(slugs)}. For each: person row with cohort/legal_status*/aliases copied verbatim; its `official_record` profile fetched ONCE (live, or the target's wayback_url when `fetch_via: wayback` or the live page is blocked; at most 1 request per 2 s to web.archive.org, stop that host on HTTP 429 and continue next run), full article text as the raw file; the alias leaf rows and one `official_attribution` edge per alias whose text is literally in the page. No other fetches for these subjects; never search for an alias. Then, for each of {', '.join(pend) or '(none)'} in data/enrichment/pending/ whose subject now has a person row, run `.venv/bin/python loop/apply_enrichment.py --motivation data/enrichment/pending/<file>` (it refuses a quote that is not verbatim in the saved page; a refusal is not an error, note it and move on). Finish with `.venv/bin/python -m collector export-intelosint` and `.venv/bin/python loop/validate_intelosint.py`; put the RESULT line in the run file.
- Done when: score.py shows every new official_record cell >= 0.9 and the new official_attribution edges found with full credit, or each miss is explained (status code, host limit) in the run file; validate.py reports no legal-status or cohort differences.
- Fix: | Commits: | Evidence: | Score: | How to verify: .venv/bin/python loop/score.py -v
- Validator: {now} created by loop/promote_candidates.py
""")
if os.path.exists(STATE + "/STOP"): os.remove(STATE + "/STOP")
print(f"promoted {len(slugs)}; backlog DC-{nid:03d}; STOP removed")
