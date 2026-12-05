#!/usr/bin/env python3
"""
Record a validation verdict: append to VALIDATED.md, update BACKLOG.md item statuses, keep scores.jsonl,
optionally merge the candidate into main, and raise STOP when the loop should end.  Validator-owned.

usage: record_verdict.py --result STATE/runs/validate-*.json [--auto-items | --items DC-002,DC-003]
                         [--verdict accept|reject] [--note TEXT] [--merge] [--main DIR] [--state DIR]
"""
import argparse, datetime as dt, json, os, re, subprocess, sys

MAIN_DEFAULT = "/root/projects/COMP 426 Final Project"
STATE_DEFAULT = "/root/projects/comp426-osint-loop"
STOP_SCORE = 0.90
PLATEAU_RUNS = 3
PLATEAU_EPS = 0.01
MAX_VALIDATIONS = 60


def sh(args, cwd=None):
    p = subprocess.run(args, cwd=cwd, capture_output=True, text=True)
    return p.returncode, (p.stdout or "").strip(), (p.stderr or "").strip()


def parse_backlog(text):
    items, cur = [], None
    for line in text.splitlines(keepends=True):
        m = re.match(r"^### (DC-\d+) \[(P\d)\] \[status: ([\w-]+)\] (.*)$", line.rstrip("\n"))
        if m:
            cur = {"id": m.group(1), "prio": m.group(2), "status": m.group(3), "title": m.group(4), "lines": [line]}
            items.append(cur)
        elif cur is not None and line.startswith("### "):
            cur = None
        elif cur is not None:
            cur["lines"].append(line)
    for it in items:
        body = "".join(it["lines"])
        m = re.search(r"Commits:\s*([0-9a-fA-F][0-9a-fA-F ,]*)", body)
        it["commits"] = [c for c in re.split(r"[ ,]+", m.group(1).strip()) if c] if m else []
    return items


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--result", required=True)
    ap.add_argument("--auto-items", action="store_true")
    ap.add_argument("--items", default="")
    ap.add_argument("--verdict", choices=["accept", "reject"])
    ap.add_argument("--note", default="")
    ap.add_argument("--merge", action="store_true")
    ap.add_argument("--main", default=MAIN_DEFAULT)
    ap.add_argument("--state", default=STATE_DEFAULT)
    a = ap.parse_args()
    MAIN, STATE = a.main, a.state
    res = json.load(open(a.result))
    sha = res["candidate"]; sha7 = sha[:7]
    verdict = a.verdict or res["verdict"]
    now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    backlog_path = os.path.join(STATE, "BACKLOG.md")
    backlog = open(backlog_path, encoding="utf-8").read()
    items = parse_backlog(backlog)
    chosen = []
    if a.items:
        want = set(x.strip() for x in a.items.split(",") if x.strip())
        chosen = [it for it in items if it["id"] in want]
    elif a.auto_items:
        for it in items:
            if it["status"] != "ready":
                continue
            if not it["commits"]:
                print(f"  note: {it['id']} is ready but lists no commits; skipped")
                continue
            if all(sh(["git", "-C", MAIN, "merge-base", "--is-ancestor", c, sha])[0] == 0 for c in it["commits"]):
                chosen.append(it)
    ids = [it["id"] for it in chosen]

    # ---- BACKLOG.md targeted edits
    new_status = "verified" if verdict == "accept" else "rejected"
    rej_text = " | ".join(res.get("rejections", [])[:6])
    if len(rej_text) > 700:
        rej_text = rej_text[:700] + " ..."
    note = (a.note + " " if a.note else "") + (rej_text if verdict == "reject" else f"accepted; adjusted score {res.get('adjusted_score')}")
    for it in chosen:
        head = it["lines"][0]
        new_head = head.replace(f"[status: {it['status']}]", f"[status: {new_status}]")
        block = "".join(it["lines"])
        vline = f"- Validator: {now} {sha7} {new_status}: {note}\n"
        if re.search(r"^- Validator:.*$", block, re.M):
            new_block = re.sub(r"^- Validator:.*\n?", vline, block, count=1, flags=re.M)
        else:
            new_block = block.rstrip("\n") + "\n" + vline + ("\n" if block.endswith("\n\n") else "")
        new_block = new_block.replace(head, new_head, 1)
        backlog = backlog.replace(block, new_block, 1)
    open(backlog_path, "w", encoding="utf-8").write(backlog)

    # ---- merge
    merged, merge_msg = False, ""
    if verdict == "accept" and a.merge:
        code, branch, _ = sh(["git", "-C", MAIN, "branch", "--show-current"])
        if branch != "main":
            merge_msg = f"not merged: main checkout is on branch {branch!r}"
        else:
            msg = f"merge: collector — {', '.join(ids) or 'no items'} (validated {sha7}, score {res.get('adjusted_score')})"
            code, out, err = sh(["git", "-C", MAIN, "merge", "--no-ff", sha, "-m", msg])
            if code == 0:
                merged = True; merge_msg = f"merged {sha7} into main"
            else:
                sh(["git", "-C", MAIN, "merge", "--abort"])
                merge_msg = f"MERGE_FAILED: {err[:300]}"
    # ---- VALIDATED.md
    d = res.get("score_detail", {})
    cs = [c["status"] for c in res.get("cells", [])]
    entry = [f"## {now} candidate {sha7} — {verdict.upper()}",
             f"- Items: {', '.join(ids) or '(none matched ready items with commits in this candidate)'}",
             f"- Score: raw {res.get('raw_score')} → adjusted {res.get('adjusted_score')} (coverage {d.get('coverage')}, edge recall {d.get('edge_recall')}, {d.get('cells_found')}/{d.get('cells_total')} cells, {d.get('edges_found')}/{d.get('edges_expected')} edges found, {d.get('edges_full_credit')} full credit, sanctioned share {d.get('sanctioned_share')})",
             f"- Checks: protected_files ok={res.get('checks', {}).get('protected_files', {}).get('ok')}, sqlite ok={res.get('checks', {}).get('sqlite', {}).get('ok')}, cells ok/soft/mismatch {cs.count('ok')}/{cs.count('soft')}/{cs.count('mismatch')}, bad edges {sum(1 for e in res.get('edges', []) if e['status'] == 'bad')}, request logs {[(r['file'].split('/')[-1], r['live'], len(r['violations'])) for r in res.get('request_logs', [])]}, network sample {[(n['key'], n.get('status'), n['result']) for n in res.get('network', [])]}",
             f"- Merge: {merge_msg or 'n/a'}",
             f"- Result file: {a.result}"]
    if a.note:
        entry.append(f"- Validator note: {a.note}")
    if res.get("rejections"):
        entry.append("- Rejections (instructions for the next collector run):")
        entry += [f"  - {r}" for r in res["rejections"][:40]]
    if res.get("warnings"):
        entry.append(f"- Warnings ({len(res['warnings'])}):")
        entry += [f"  - {w}" for w in res["warnings"][:15]]
    with open(os.path.join(STATE, "VALIDATED.md"), "a", encoding="utf-8") as f:
        f.write("\n" + "\n".join(entry) + "\n")
    open(os.path.join(STATE, "last_candidate.txt"), "w").write(sha + "\n")

    # ---- scores history + stop condition
    hist_path = os.path.join(STATE, "scores.jsonl")
    with open(hist_path, "a") as f:
        f.write(json.dumps({"ts": now, "candidate": sha, "verdict": verdict, "raw": res.get("raw_score"), "adjusted": res.get("adjusted_score"), "items": ids, "merged": merged}) + "\n")
    hist = [json.loads(l) for l in open(hist_path) if l.strip()]
    accepted = [h["adjusted"] for h in hist if h["verdict"] == "accept" and h.get("adjusted") is not None]
    stop = None
    stop_score = STOP_SCORE
    try:
        stop_score = float(open(os.path.join(STATE, "stop_score.txt")).read().strip())   # owner/validator override
    except Exception:
        pass
    if accepted and accepted[-1] >= stop_score:
        stop = f"adjusted score {accepted[-1]} >= {stop_score}"
    elif len(accepted) >= PLATEAU_RUNS and max(accepted[-PLATEAU_RUNS:]) - min(accepted[-PLATEAU_RUNS:]) <= PLATEAU_EPS:
        stop = f"plateau: last {PLATEAU_RUNS} accepted scores {accepted[-PLATEAU_RUNS:]} within {PLATEAU_EPS}"
    elif len(hist) >= MAX_VALIDATIONS:
        stop = f"safety cap: {len(hist)} validations recorded"
    if stop and os.path.exists(os.path.join(STATE, "HOLD")):
        print(f"stop rule met ({stop}) but STATE/HOLD exists (expansion pending): not stopping")
        stop = None
    if stop:
        with open(os.path.join(STATE, "STOP"), "w") as f:
            f.write(f"{now} {stop}\n")
    print(f"RECORDED {verdict} for {sha7}; items {ids}; {merge_msg or 'no merge requested'}")
    if stop:
        print(f"STOP: {stop}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
