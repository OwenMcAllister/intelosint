#!/usr/bin/env python3
"""Validator-owned. Ends the loop when it is idle: the last 3 validator passes found nothing new and the backlog has no
open / rejected / ready / in-progress item. Prints STOP and writes STATE/STOP in that case (unless STATE/HOLD exists)."""
import datetime as dt, os, re, sys
STATE = sys.argv[1] if len(sys.argv) > 1 else "/root/projects/comp426-osint-loop"
runs = sorted(f for f in os.listdir(os.path.join(STATE, "runs")) if f.startswith("validator-") and f.endswith(".md"))
last = runs[-3:]
idle = len(last) == 3 and all("nothing-new" in f for f in last)
backlog = open(os.path.join(STATE, "BACKLOG.md"), encoding="utf-8").read()
active = re.findall(r"^### (DC-\d+) \[P\d\] \[status: (open|rejected|ready|in-progress)\]", backlog, re.M)
if idle and not active and not os.path.exists(os.path.join(STATE, "HOLD")):
    now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    open(os.path.join(STATE, "STOP"), "w").write(f"{now} idle: 3 validator passes with nothing new and no active backlog items\n")
    print("STOP: idle")
else:
    print(f"continue (idle_passes={idle}, active_items={[a[0] for a in active]})")
