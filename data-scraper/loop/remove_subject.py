#!/usr/bin/env python3
"""Withdraw subjects everywhere: targets.yaml, data/personas.sqlite (person row and everything under it),
enrichment files; commit on main; then push so the live database drops them too.
Waits until neither loop role is working and the collector branch is merged, and holds both locks while it works,
so the binary database never changes on two branches at once.
usage: remove_subject.py [--wait MINUTES] slug [slug ...]"""
import argparse, glob, json, os, re, sqlite3, subprocess, sys, time, yaml
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); STATE = "/root/projects/comp426-osint-loop"
ap = argparse.ArgumentParser(); ap.add_argument("--wait", type=int, default=0); ap.add_argument("slugs", nargs="+"); a = ap.parse_args()
os.chdir(REPO); sh = lambda *c: subprocess.run(c, capture_output=True, text=True)
locks = [f"{STATE}/locks/collector.lock", f"{STATE}/locks/validator.lock"]
def free():
    fresh = [l for l in locks if os.path.exists(l) and time.time() - os.path.getmtime(l) < 5400]
    return (not fresh and not sh("git", "status", "--porcelain", "--untracked-files=no").stdout.strip()
            and sh("git", "rev-list", "--count", "main..collector").stdout.strip() == "0")
end = time.time() + a.wait * 60
while not free():
    if time.time() > end: sys.exit("loop is busy or the collector branch is unmerged; nothing was changed")
    time.sleep(20)
for l in locks: open(l, "w").write(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()) + " remove_subject.py\n")
try:
    rm = set(a.slugs); t = open("targets.yaml").read(); before = yaml.safe_load(t)["people"]; out = []; skip = False
    for ln in t.split("\n"):
        m = re.match(r"^\s{0,2}- slug: (\S+)\s*$", ln)
        if m: skip = m.group(1).strip("\"'") in rm
        if not skip: out.append(ln)
    new = "\n".join(out); left = yaml.safe_load(new)["people"]
    found = rm & {p["slug"] for p in before}
    assert len(left) == len(before) - len(found) and not rm & {p["slug"] for p in left}
    open("targets.yaml", "w").write(new)
    c = sqlite3.connect("data/personas.sqlite"); c.execute("PRAGMA foreign_keys=ON")
    gone_posts = {r[0] for r in c.execute(f"SELECT post_id FROM post JOIN profile USING(profile_id) JOIN person USING(person_id) WHERE slug IN ({','.join('?' * len(rm))})", sorted(rm))}
    n = c.execute(f"DELETE FROM person WHERE slug IN ({','.join('?' * len(rm))})", sorted(rm)).rowcount
    assert not c.execute("PRAGMA foreign_key_check").fetchall(); c.commit(); c.close()
    for f in glob.glob("data/enrichment/*.json"):
        d = json.load(open(f))
        if isinstance(d, list) and d and isinstance(d[0], dict) and "slug" in d[0]:
            k = [x for x in d if x["slug"] not in rm]
            if len(k) != len(d): json.dump(k, open(f, "w"), ensure_ascii=False, indent=1)
    yd = "data/enrichment/youtube_dates.json"
    if gone_posts and os.path.exists(yd):
        json.dump([x for x in json.load(open(yd)) if x["post_id"] not in gone_posts], open(yd, "w"), ensure_ascii=False, indent=1)
    for s in rm:
        for f in glob.glob(f"data/enrichment/pending/{s}.json"): os.remove(f)
    subprocess.check_call(["git", "add", "-A", "targets.yaml", "data/personas.sqlite", "data/enrichment"])
    subprocess.check_call(["git", "commit", "-q", "-m", f"targets: withdraw {', '.join(sorted(rm))} at the owner's request"])
    open(f"{STATE}/BACKLOG.md", "a").write(f"\n<!-- {time.strftime('%Y-%m-%dT%H:%MZ', time.gmtime())} owner withdrew {', '.join(sorted(rm))}: removed from targets.yaml and the database on main. Never re-add or re-collect them. -->\n")
    print(f"withdrawn: targets {len(found)}, person rows {n}")
finally:
    for l in locks:
        if os.path.exists(l) and "remove_subject.py" in open(l).read(): os.remove(l)
print(sh(sys.executable, "loop/push_supabase.py").stdout.strip()[:400])
