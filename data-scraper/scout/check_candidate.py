#!/usr/bin/env python3
"""Deterministic gate for a scouted threat-actor candidate. usage: check_candidate.py candidates/<slug>.yaml
Exit 0 and print OK only when every check passes. A failing candidate is corrected from its record, never by changing this file."""
import re, sys, os, glob, datetime, yaml
HERE = os.path.dirname(os.path.abspath(__file__))
TARGETS = "/root/projects/COMP 426 Final Project/targets.yaml"
OFFICIAL = ("justice.gov", "fbi.gov", "treasury.gov", "cisa.gov", "state.gov", "ic3.gov", "secretservice.gov", "ice.gov",
            "uscourts.gov", "europol.europa.eu", "eurojust.europa.eu", "nationalcrimeagency.gov.uk", "cps.gov.uk",
            "police.uk", "gov.uk", "afp.gov.au", "cyber.gov.au", "canada.ca", "rcmp-grc.gc.ca", "bka.de", "politie.nl",
            "om.nl", "interpol.int", "rewardsforjustice.net", "eumostwanted.eu", "europa.eu", "ncsc.gov.uk", "bsi.bund.de", "justice.gouv.fr", "polizei.de", "police.gov.sg", "ag.gov.au")
STATUS_WORDS = {"indicted": ("indict", "charged", "complaint"), "pleaded_guilty": ("pleaded guilty", "pled guilty", "guilty plea", "plead guilty"),
                "convicted": ("convicted", "found guilty", "sentenced"), "sanctioned": ("sanction", "designat"),
                "wanted": ("wanted", "reward"), "none": ()}
norm = lambda s: re.sub(r"\s+", " ", s.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')).strip()
def main(path):
    errs = []
    c = yaml.safe_load(open(path))
    sc = c.get("scout") or {}
    for k in ("slug", "display_name", "cohort", "legal_status", "legal_status_summary", "legal_status_source_url", "aliases", "profiles"):
        if k not in c: errs.append(f"missing {k}")
    if errs: return errs
    slug = c["slug"]
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", slug) or os.path.basename(path) != slug + ".yaml": errs.append("slug must be kebab-case and equal the file name")
    if c.get("category") != "cyber" or c["cohort"] not in ("cyber_attributed", "cyber_group"): errs.append("category must be cyber; cohort cyber_attributed or cyber_group")
    if c["legal_status"] not in STATUS_WORDS: errs.append("legal_status not in enum")
    if c["cohort"] == "cyber_attributed" and c["legal_status"] == "none": errs.append("an individual needs a stated legal status")
    try:
        if c.get("legal_status_as_of"): datetime.date.fromisoformat(str(c["legal_status_as_of"]))
    except ValueError: errs.append("legal_status_as_of must be YYYY-MM-DD or null")
    url = c["legal_status_source_url"]; host = re.sub(r"^https?://([^/]+).*", r"\1", url).lower()
    if not url.startswith("https://") or not any(host == d or host.endswith("." + d) for d in OFFICIAL): errs.append(f"source host {host} is not an official government/law-enforcement domain")
    tp, rp = sc.get("text_path", ""), sc.get("raw_path", "")
    if not (os.path.isfile(tp) and os.path.isfile(rp) and os.path.abspath(rp).startswith(HERE)): return errs + ["scout.raw_path / scout.text_path missing or outside scout/raw"]
    text = norm(open(tp, encoding="utf-8", errors="replace").read()); low = text.lower()
    if len(text) < 1500: errs.append("saved text shorter than 1500 chars: a block page or an excerpt, not the full record")
    if any(w in low for w in ("access denied", "just a moment", "enable javascript and cookies")) and len(text) < 4000: errs.append("saved text looks like a bot-challenge page")
    if not sc.get("fetched_url", "").startswith("https://"): errs.append("scout.fetched_url missing")
    names = [w for w in re.split(r"[\s,]+", norm(c["display_name"])) if len(w) > 2]
    if c["cohort"] == "cyber_group":
        if norm(c["display_name"]).lower() not in low: errs.append("group name not literally in the record")
    elif not all(w.lower() in low for w in names): errs.append("not every part of display_name is in the record")
    if not isinstance(c["aliases"], list): errs.append("aliases must be a list")
    for a in c["aliases"] or []:
        if norm(str(a)) not in text: errs.append(f"alias {a!r} is not literally (case-sensitive) in the record")
        if len(str(a)) < 3: errs.append(f"alias {a!r} too short")
    words = STATUS_WORDS.get(c["legal_status"], ())
    if words and not any(w in low for w in words): errs.append(f"record never uses wording for status {c['legal_status']}")
    if c["legal_status"] in ("indicted", "wanted", "sanctioned") and re.search(r"\b(convicted|is guilty|was guilty)\b", c["legal_status_summary"].lower()) and "no conviction" not in c["legal_status_summary"].lower(): errs.append("summary upgrades an allegation")
    if re.search(r"\b(born|date of birth|d\.o\.b|dob)\b|\b\d{1,5} [A-Z][a-z]+ (Street|St\.|Avenue|Ave\.|Road|Rd\.)", c["legal_status_summary"]): errs.append("summary contains birth date or address detail")
    if c["cohort"] == "cyber_attributed":
        q = sc.get("adult_evidence", "")
        if not q or norm(q) not in text: errs.append("scout.adult_evidence must be a verbatim phrase from the record showing the person is an adult (e.g. 'Surname, 31,')")
        elif not any(int(n) >= 18 and int(n) < 100 for n in re.findall(r"\b(\d{2})\b", q)) and not re.search(r"\b(19[3-9]\d|200[0-6])\b", q): errs.append("adult_evidence shows no age >= 18 or birth year <= 2006")
    m = sc.get("motivation")
    if m:
        if m.get("value") not in ("financial", "espionage", "hacktivism") or m.get("basis") not in ("official_adjudicated", "official_statement"): errs.append("motivation value/basis invalid")
        if norm(m.get("quote", "")) not in text or len(m.get("quote", "")) < 40: errs.append("motivation quote is not verbatim in the record")
        if (m.get("basis") == "official_adjudicated") != (c["legal_status"] in ("convicted", "pleaded_guilty")): errs.append("motivation basis does not match legal_status")
    recs = [p for p in c["profiles"] if p.get("platform") == "official_record"]
    if len(recs) != 1 or recs[0].get("url") != url or not re.fullmatch(r"[a-z0-9-]+", recs[0].get("handle", "")): errs.append("exactly one official_record profile whose url equals legal_status_source_url")
    if sorted(p["handle"] for p in c["profiles"] if p.get("platform") == "alias") != sorted(map(str, c["aliases"])): errs.append("one alias leaf profile per alias, nothing else")
    if any(p.get("platform") not in ("official_record", "alias") for p in c["profiles"]): errs.append("scouts may only add official_record and alias profiles")
    # --- quality bar added 2026-12-03 after review of the first intakes
    name = norm(c["display_name"]); online = [str(x) for x in (c["aliases"] or []) if norm(str(x)).lower() != name.lower()]
    if c["cohort"] == "cyber_attributed":
        if not online: errs.append("an individual needs at least one ONLINE alias/moniker printed by the record (not the own name); alias-less people are out of scope")
        if not sc.get("alias_is_online_evidence") or norm(sc.get("alias_is_online_evidence", "")) not in text or not re.search(r"online|moniker|handle|username|nickname|screen name|hacker name|known online|alias(es)? [\"“]", sc.get("alias_is_online_evidence", "").lower()):
            errs.append("scout.alias_is_online_evidence must be a verbatim phrase showing the alias is an online moniker/handle (a fake real-sounding name used in a fraud is NOT one)")
        surname = names[-1].lower() if names else ""
        if low.count(surname) < 3: errs.append("the record is not about this person (surname appears fewer than 3 times)")
        if c["legal_status"] in ("indicted", "wanted") and c.get("legal_status_as_of") and str(c["legal_status_as_of"]) < "2023-01-01" and not sc.get("status_recheck_url"):
            errs.append("an allegation older than 2023 needs scout.status_recheck_url: a later official page you fetched confirming the case is still unresolved; otherwise skip the person")
    else:
        if low.count(name.lower()) < 3 or name.lower() not in low[:3000]: errs.append("the record is not about this group (name must be in the title/opening and appear at least 3 times)")
        if len(name) < 5 and not online: errs.append("group name too short/ambiguous without another printed name")
    links = c.get("declared_links") or []
    if sorted(l.get("to") for l in links) != sorted("alias/" + str(a) for a in c["aliases"]) or any(l.get("edge_type") != "official_attribution" for l in links): errs.append("one official_attribution link per alias")
    seen = {}
    for p in yaml.safe_load(open(TARGETS))["people"]: seen[p["slug"]] = [p["display_name"]] + list(map(str, p.get("aliases") or []))
    for f in glob.glob(os.path.join(HERE, "candidates", "*.yaml")):
        if os.path.abspath(f) != os.path.abspath(path):
            o = yaml.safe_load(open(f)); seen[o["slug"]] = [o["display_name"]] + list(map(str, o.get("aliases") or []))
    mine = {norm(x).lower() for x in [c["display_name"]] + list(map(str, c["aliases"] or []))}
    for s, vals in seen.items():
        if s == slug or mine & {norm(v).lower() for v in vals}: errs.append(f"duplicate of existing subject/candidate {s}")
    return errs
if __name__ == "__main__":
    e = main(sys.argv[1])
    print("OK" if not e else "FAIL\n- " + "\n- ".join(e)); sys.exit(1 if e else 0)
