#!/usr/bin/env python3
"""
Write reviewed enrichment files into data/personas.sqlite. See docs/DATA-STANDARD.md section 9.

    apply_enrichment.py [--repo DIR] [--db PATH] [--motivation FILE] [--pgp FILE] [--youtube-dates FILE] [--notes FILE]
                        [--dry-run]

With no file it only applies db/migrations/003_intelosint.sql and 004_intelosint_evidence.sql when the database does
not have them yet.
Every file is a JSON array. All files are checked first; if any entry fails, nothing is written and the exit code is 2.
Running the same files again changes nothing.

--motivation     [{slug, motivation, basis, quote, source_url, raw_path}]
                 motivation: financial | espionage | hacktivism | unknown
                 basis: official_adjudicated | official_statement | self_described
                 quote: the sentence that states the motivation, copied verbatim from source_url
                 raw_path: the saved copy of that page. The quote must be in its text (gunzipped when it is gzip,
                 tags stripped, character references decoded, white space collapsed), or the entry is refused.
                 Cyber cohorts only. 'unknown' clears the other fields.
--pgp            [{platform, handle_normalized, fingerprint, armored_key|null, source_url, raw_path|null, fetched_at,
                   proof, proof_url, evidence_snippet, proof_raw_path, profile_link_raw_path|null,
                   profile_link_snippet|null}]
                 proof: posted_on_profile | signed_message | keyserver_only
                 When armored_key is given, its fingerprint is recomputed here and must equal `fingerprint`.
                 proof_raw_path: the saved copy of proof_url. It must hold evidence_snippet literally and show the
                 key: the fingerprint, its last 16 hexadecimal digits (the 64-bit key id) or the key block itself.
                 profile_link_*: required when proof_url is not on a host of one of the subject's own profiles, and
                 only then: a saved page of this very profile and the passage of it that links to proof_url.
                 Never for official_record or alias rows; keyserver_only never for a cyber cohort (section 8:
                 no keyserver lookups, and a keyserver entry is not a page the subject controls).
--youtube-dates  [{post_id, posted_at, posted_at_src}]
                 posted_at: ISO 8601 UTC. Fills only YouTube posts whose posted_at is NULL.
--notes          [{platform, handle_normalized, kind, note|null}]
                 kind: attribution (why the account is listed for the subject) | caveat (a warning about the row)
                 note: one line that is literally inside a `note` of the same subject in targets.yaml; null removes
                 the stored note. The export prints it in personas.notes.
"""
import argparse, base64, binascii, datetime as dt, gzip, hashlib, html, json, os, re, sqlite3, sys
from urllib.parse import urlparse

MOTIVATIONS = ("financial", "espionage", "hacktivism", "unknown")
BASES = ("official_adjudicated", "official_statement", "self_described")
PROOFS = ("posted_on_profile", "signed_message", "keyserver_only")
NOT_ACCOUNTS = ("official_record", "alias")
NOTE_KINDS = ("attribution", "caveat")


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


def parse_time(value):
    """ISO 8601 with an explicit offset -> aware datetime, else None."""
    if not isinstance(value, str):
        return None
    try:
        t = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else None


def url_problem(value):
    if not isinstance(value, str) or not value.strip() or value != value.strip():
        return "must be a URL"
    u = urlparse(value)
    host = (u.hostname or "").lower()
    if u.scheme not in ("http", "https") or "." not in host:
        return "must be an http(s) URL"
    if host.endswith(".onion") or ".onion." in host:
        return "onion services are out of scope"
    return None


def text_problem(value):
    if not isinstance(value, str) or not value.strip():
        return "must be non-empty text"
    if "\x00" in value:
        return "contains a NUL character"
    return None


# ----------------------------------------------------------------------------- saved evidence files
def saved_text(repo, raw_path):
    """Content of a saved evidence file as text (gunzipped when the first bytes say gzip), or None when there is no file."""
    if not isinstance(raw_path, str) or not raw_path.strip() or os.path.isabs(raw_path):
        return None
    path = os.path.join(repo, raw_path)
    if not os.path.isfile(path):
        return None
    data = open(path, "rb").read()
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    return data.decode("utf-8", errors="replace")


def squeeze(text):
    return " ".join(text.split())


def page_text(source):
    """What a reader of the page sees: tags removed, character references decoded, white space collapsed."""
    return squeeze(html.unescape(re.sub(r"<[^>]*>", "", source)))


def shows_key(source, fingerprint, armored):
    """True when the saved page holds the fingerprint, its 64-bit key id or the key block (ignoring tags and white space)."""
    flat = re.sub(r"\s+", "", html.unescape(re.sub(r"<[^>]*>", "", source)))
    if fingerprint in flat.upper() or fingerprint[-16:] in flat.upper():
        return True
    if not armored:
        return False
    lines = [line.strip() for line in armored.strip().splitlines()[1:-1]]
    body = "".join(line for line in lines[lines.index("") + 1 if "" in lines else 0:] if line and not line.startswith("="))
    return len(body) >= 64 and body in flat


# ----------------------------------------------------------------------------- OpenPGP fingerprints
def key_fingerprints(armored):
    """Fingerprints (uppercase hex) of every public key and subkey packet in an ASCII-armored block."""
    blocks = re.findall(r"-----BEGIN PGP PUBLIC KEY BLOCK-----(.*?)-----END PGP PUBLIC KEY BLOCK-----", armored, re.S)
    if not blocks:
        raise ValueError("no PGP PUBLIC KEY BLOCK")
    out = []
    for block in blocks:
        lines = [line.strip() for line in block.strip().splitlines()]
        if "" in lines:                                   # armor headers end at the first blank line
            lines = lines[lines.index("") + 1:]
        else:
            lines = [line for line in lines if ":" not in line]
        body = "".join(line for line in lines if line and not line.startswith("="))
        try:
            data = base64.b64decode(body, validate=True)
        except (binascii.Error, ValueError) as error:
            raise ValueError(f"armor is not valid base64 ({error})")
        i = 0
        while i < len(data):
            head = data[i]
            if not head & 0x80:
                raise ValueError("bad packet header")
            i += 1
            if head & 0x40:                               # new format
                tag, first = head & 0x3F, data[i]
                if first < 192:
                    size, i = first, i + 1
                elif first < 224:
                    size, i = ((first - 192) << 8) + data[i + 1] + 192, i + 2
                elif first == 255:
                    size, i = int.from_bytes(data[i + 1:i + 5], "big"), i + 5
                else:
                    raise ValueError("partial-length packet in a key block")
            else:                                         # old format
                tag, kind = (head >> 2) & 0x0F, head & 3
                if kind == 3:
                    size = len(data) - i
                else:
                    width = (1, 2, 4)[kind]
                    size, i = int.from_bytes(data[i:i + width], "big"), i + width
            packet = data[i:i + size]
            if len(packet) != size:
                raise ValueError("truncated packet")
            i += size
            if tag in (6, 14):
                version = packet[0]
                if version == 4:
                    out.append(hashlib.sha1(b"\x99" + size.to_bytes(2, "big") + packet).hexdigest().upper())
                elif version in (5, 6):
                    lead = b"\x9a" if version == 5 else b"\x9b"
                    out.append(hashlib.sha256(lead + size.to_bytes(4, "big") + packet).hexdigest().upper())
                else:
                    raise ValueError(f"unsupported key version {version}")
    if not out:
        raise ValueError("no public key packet")
    return out


# ----------------------------------------------------------------------------- checks
def check_motivation(con, items, errors, repo):
    plan, seen = [], {}
    for n, it in enumerate(items):
        where = f"motivation[{n}]"
        if not isinstance(it, dict):
            errors.append(f"{where}: not an object"); continue
        slug, motivation = it.get("slug"), it.get("motivation")
        where = f"motivation[{n}] {slug}"
        row = con.execute("SELECT person_id, cohort FROM person WHERE slug=?", (slug,)).fetchone()
        bad = []
        if row is None:
            bad.append("slug is not in the person table")
        if motivation not in MOTIVATIONS:
            bad.append(f"motivation {motivation!r} is not one of {'|'.join(MOTIVATIONS)}")
        basis, quote, source, raw_path = it.get("basis"), it.get("quote"), it.get("source_url"), it.get("raw_path")
        if motivation == "unknown":
            if any(v is not None for v in (basis, quote, source, raw_path)):
                bad.append("motivation 'unknown' must not carry basis, quote, source_url or raw_path")
        elif motivation in MOTIVATIONS:
            if row is not None and not row["cohort"].startswith("cyber_"):
                bad.append(f"cohort {row['cohort']} is not a threat actor; its motivation stays 'unknown'")
            if basis not in BASES:
                bad.append(f"basis {basis!r} is not one of {'|'.join(BASES)}")
            if text_problem(quote):
                bad.append(f"quote {text_problem(quote)}")
            if url_problem(source):
                bad.append(f"source_url {url_problem(source)}")
            saved = saved_text(repo, raw_path)
            if saved is None:
                bad.append(f"raw_path {raw_path!r} is not a saved file in the repository; a motivation needs its evidence file")
            elif not text_problem(quote) and squeeze(quote) not in page_text(saved):
                bad.append(f"the quote is not in the text of {raw_path}; a quote must be verbatim")
        values = (motivation, basis, quote, source, raw_path)
        if slug in seen and seen[slug] != values:
            bad.append("slug appears twice with different values")
        seen[slug] = values
        errors.extend(f"{where}: {b}" for b in bad)
        if not bad:
            plan.append((row["person_id"], values))
    return plan


def check_pgp(con, items, errors, warnings, repo):
    plan, seen_key, seen_pair = [], {}, {}
    for n, it in enumerate(items):
        where = f"pgp[{n}]"
        if not isinstance(it, dict):
            errors.append(f"{where}: not an object"); continue
        platform, handle = it.get("platform"), it.get("handle_normalized")
        where = f"pgp[{n}] {platform}/{handle}"
        bad = []
        row = con.execute("""SELECT profile_id, p.person_id, canonical_url, raw_blob_path, cohort FROM profile p JOIN person USING(person_id)
                             WHERE platform=? AND handle_normalized=?""", (platform, handle)).fetchone()
        if row is None:
            bad.append("no such profile (platform, handle_normalized)")
        elif platform in NOT_ACCOUNTS:
            bad.append(f"{platform} rows are not accounts and never carry a key")
        fingerprint = it.get("fingerprint")
        fingerprint = re.sub(r"\s+", "", fingerprint).upper() if isinstance(fingerprint, str) else ""
        if not re.fullmatch(r"[0-9A-F]{40}|[0-9A-F]{64}", fingerprint):
            bad.append("fingerprint must be 40 or 64 hex digits (a full fingerprint, not a key id)")
        armored = it.get("armored_key")
        if armored is not None:
            if not isinstance(armored, str) or "PRIVATE KEY" in armored:
                bad.append("armored_key must be an ASCII-armored PUBLIC key")
            else:
                try:
                    found = key_fingerprints(armored)
                    if fingerprint not in found:
                        bad.append(f"fingerprint is not in armored_key (key holds {', '.join(found)})")
                    elif fingerprint != found[0]:
                        warnings.append(f"{where}: fingerprint is a subkey of {found[0]}")
                except (ValueError, IndexError) as error:
                    bad.append(f"armored_key cannot be parsed: {error}")
        for field in ("source_url", "proof_url"):
            if url_problem(it.get(field)):
                bad.append(f"{field} {url_problem(it.get(field))}")
        if parse_time(it.get("fetched_at")) is None:
            bad.append("fetched_at must be ISO 8601 with a time zone")
        proof = it.get("proof")
        if proof not in PROOFS:
            bad.append(f"proof {proof!r} is not one of {'|'.join(PROOFS)}")
        elif proof == "keyserver_only" and row is not None and row["cohort"].startswith("cyber_"):
            bad.append("keyserver_only is not accepted for a cyber cohort (DATA-STANDARD section 8)")
        raw_path = it.get("raw_path")
        if raw_path is not None and (not isinstance(raw_path, str) or not os.path.isfile(os.path.join(repo, raw_path))):
            bad.append(f"raw_path {raw_path!r} does not exist")
        snippet = it.get("evidence_snippet")
        if text_problem(snippet):
            bad.append(f"evidence_snippet {text_problem(snippet)}")
        proof_raw_path = it.get("proof_raw_path")
        saved = saved_text(repo, proof_raw_path)
        if saved is None:
            bad.append(f"proof_raw_path {proof_raw_path!r} is not a saved file in the repository; a key needs the saved proof page")
        else:
            if not text_problem(snippet) and snippet not in saved:
                bad.append(f"evidence_snippet is not in {proof_raw_path}")
            if not shows_key(saved, fingerprint, armored if isinstance(armored, str) else None):
                bad.append(f"{proof_raw_path} shows neither the fingerprint, its last 16 digits nor the key block")
        link_path, link_snippet = it.get("profile_link_raw_path"), it.get("profile_link_snippet")
        if row is not None and not url_problem(it.get("proof_url")):
            own = [r[0] for r in con.execute("SELECT canonical_url FROM profile WHERE person_id=?", (row["person_id"],))]
            hosts = {(urlparse(u).hostname or "").lower().removeprefix("www.") for u in own}
            page = urlparse(it["proof_url"])
            proof_host = (page.hostname or "").lower().removeprefix("www.")
            if proof_host in hosts:
                if link_path is not None or link_snippet is not None:
                    bad.append("profile_link_raw_path and profile_link_snippet are only for a proof page on another host")
            else:
                linked = saved_text(repo, link_path)
                folder = os.path.dirname(row["raw_blob_path"] or "")
                if linked is None or not folder or os.path.dirname(link_path) != folder:
                    bad.append(f"proof_url host {proof_host} is not the host of any profile of this subject, so profile_link_raw_path "
                               f"must be a saved page of this profile (a file in {folder or 'its raw folder'}) that links to it")
                elif text_problem(link_snippet) or link_snippet not in linked:
                    bad.append(f"profile_link_snippet is not in {link_path}")
                elif (proof_host + page.path.rstrip("/")).lower() not in link_snippet.lower():
                    bad.append(f"profile_link_snippet does not contain {proof_host + page.path.rstrip('/')}")
        key_values = (armored, it.get("source_url"), raw_path, it.get("fetched_at"))
        if fingerprint in seen_key and seen_key[fingerprint] != key_values:
            bad.append("fingerprint appears twice with different key fields")
        seen_key[fingerprint] = key_values
        if row is not None:
            pair, link_values = (row["profile_id"], fingerprint), (proof, it.get("proof_url"), snippet, proof_raw_path, link_path, link_snippet)
            if pair in seen_pair and seen_pair[pair] != link_values:
                bad.append("profile and fingerprint appear twice with different proof fields")
            seen_pair[pair] = link_values
        errors.extend(f"{where}: {b}" for b in bad)
        if not bad:
            plan.append((row["profile_id"], fingerprint, key_values, link_values))
    return plan


def check_notes(con, items, errors, repo):
    """Every note must be literally inside a `note` of the same subject in targets.yaml: nothing is written from memory."""
    import yaml
    plan, seen = [], {}
    try:
        people = {p["slug"]: p for p in yaml.safe_load(open(os.path.join(repo, "targets.yaml"), encoding="utf-8"))["people"]}
    except (OSError, ValueError, KeyError, TypeError, yaml.YAMLError) as error:
        errors.append(f"notes: targets.yaml cannot be read: {error}")
        return plan
    for n, it in enumerate(items):
        where = f"notes[{n}]"
        if not isinstance(it, dict):
            errors.append(f"{where}: not an object"); continue
        platform, handle, kind, note = it.get("platform"), it.get("handle_normalized"), it.get("kind"), it.get("note")
        where = f"notes[{n}] {platform}/{handle}"
        bad = []
        row = con.execute("""SELECT profile_id, slug FROM profile p JOIN person USING(person_id)
                             WHERE platform=? AND handle_normalized=?""", (platform, handle)).fetchone()
        if row is None:
            bad.append("no such profile (platform, handle_normalized)")
        elif platform == "official_record":
            bad.append("official_record rows are not exported; put the note on the alias or account it is about")
        if kind not in NOTE_KINDS:
            bad.append(f"kind {kind!r} is not one of {'|'.join(NOTE_KINDS)}")
        if note is not None:
            if text_problem(note) or note != note.strip() or "\n" in note or "\r" in note:
                bad.append("note must be one line of text without leading or trailing white space")
            elif row is not None:
                listed = [str(p.get("note") or "") for p in people.get(row["slug"], {}).get("profiles", [])]
                listed += [str(l.get("note") or "") for l in people.get(row["slug"], {}).get("declared_links", [])]
                if not any(note in text for text in listed):
                    bad.append(f"the note is not inside a note of {row['slug']} in targets.yaml")
        key = (platform, handle)
        if key in seen and seen[key] != (kind, note):
            bad.append("profile appears twice with different values")
        seen[key] = (kind, note)
        errors.extend(f"{where}: {b}" for b in bad)
        if not bad:
            plan.append((row["profile_id"], kind, note))
    return plan


def check_youtube_dates(con, items, errors):
    plan, seen = [], {}
    for n, it in enumerate(items):
        where = f"youtube-dates[{n}]"
        if not isinstance(it, dict):
            errors.append(f"{where}: not an object"); continue
        post_id = it.get("post_id")
        where = f"youtube-dates[{n}] post {post_id}"
        bad = []
        row = con.execute("""SELECT post_id, platform, platform_post_id, posted_at, posted_at_src, post.fetched_at
                             FROM post JOIN profile USING(profile_id) WHERE post_id=?""",
                          (post_id if isinstance(post_id, int) and not isinstance(post_id, bool) else None,)).fetchone()
        if row is None:
            bad.append("no such post_id")
        elif row["platform"] != "youtube":
            bad.append(f"post belongs to a {row['platform']} profile, not youtube")
        elif "platform_post_id" in it and it["platform_post_id"] != row["platform_post_id"]:
            bad.append(f"platform_post_id {it['platform_post_id']!r} does not match the stored {row['platform_post_id']!r}")
        posted_at, src = it.get("posted_at"), it.get("posted_at_src")
        when = parse_time(posted_at)
        if when is None or when.utcoffset() != dt.timedelta(0):
            bad.append("posted_at must be ISO 8601 in UTC (ending in Z or +00:00)")
        elif row is not None and when > parse_time(row["fetched_at"]) + dt.timedelta(days=1):
            bad.append(f"posted_at {posted_at} is after the post was collected ({row['fetched_at']})")
        if text_problem(src):
            bad.append(f"posted_at_src {text_problem(src)}")
        if post_id in seen and seen[post_id] != (posted_at, src):
            bad.append("post_id appears twice with different values")
        seen[post_id] = (posted_at, src)
        errors.extend(f"{where}: {b}" for b in bad)
        if not bad:
            plan.append((row, posted_at, src))
    return plan


# ----------------------------------------------------------------------------- writes
def write_motivation(con, plan):
    changed = 0
    for person_id, values in plan:
        old = tuple(con.execute("""SELECT motivation, motivation_basis, motivation_quote, motivation_source_url, motivation_raw_path
                                   FROM person WHERE person_id=?""", (person_id,)).fetchone())
        if old[:4] != values[:4]:                         # what the export prints changed: the row counts as updated
            con.execute("""UPDATE person SET motivation=?, motivation_basis=?, motivation_quote=?, motivation_source_url=?,
                           motivation_raw_path=?, updated_at=? WHERE person_id=?""", (*values, now(), person_id))
            changed += 1
        elif old != values:                               # only the path of the evidence file: updated_at stays
            con.execute("UPDATE person SET motivation_raw_path=? WHERE person_id=?", (values[4], person_id))
            changed += 1
    return changed, len(plan) - changed


def write_pgp(con, plan):
    changed = 0
    for profile_id, fingerprint, key_values, link_values in plan:
        old = con.execute("SELECT pgp_key_id, armored_key, source_url, raw_path, fetched_at FROM pgp_key WHERE fingerprint=?",
                          (fingerprint,)).fetchone()
        touched = False
        if old is None:
            key_id = con.execute("INSERT INTO pgp_key (fingerprint, armored_key, source_url, raw_path, fetched_at) VALUES (?,?,?,?,?)",
                                 (fingerprint, *key_values)).lastrowid
            touched = True
        else:
            key_id = old["pgp_key_id"]
            if tuple(old)[1:] != key_values:
                con.execute("UPDATE pgp_key SET armored_key=?, source_url=?, raw_path=?, fetched_at=? WHERE pgp_key_id=?",
                            (*key_values, key_id))
                touched = True
        old = con.execute("""SELECT proof, proof_url, evidence_snippet, evidence_raw_path, profile_link_raw_path, profile_link_snippet
                             FROM profile_pgp_key WHERE profile_id=? AND pgp_key_id=?""", (profile_id, key_id)).fetchone()
        if old is None or tuple(old) != link_values:
            con.execute("""INSERT INTO profile_pgp_key (profile_id, pgp_key_id, proof, proof_url, evidence_snippet, evidence_raw_path,
                                                        profile_link_raw_path, profile_link_snippet) VALUES (?,?,?,?,?,?,?,?)
                           ON CONFLICT (profile_id, pgp_key_id) DO UPDATE SET proof=excluded.proof, proof_url=excluded.proof_url,
                           evidence_snippet=excluded.evidence_snippet, evidence_raw_path=excluded.evidence_raw_path,
                           profile_link_raw_path=excluded.profile_link_raw_path, profile_link_snippet=excluded.profile_link_snippet""",
                        (profile_id, key_id, *link_values))
            touched = True
        changed += touched
    return changed, len(plan) - changed


def write_youtube_dates(con, plan):
    filled = same = kept = 0
    for row, posted_at, src in plan:
        if row["posted_at"] is None:
            con.execute("UPDATE post SET posted_at=?, posted_at_src=? WHERE post_id=? AND posted_at IS NULL",
                        (posted_at, src, row["post_id"]))
            filled += 1
        elif (row["posted_at"], row["posted_at_src"]) == (posted_at, src):
            same += 1
        else:
            kept += 1                                     # a date is already stored: never overwritten
    return filled, same, kept


def write_notes(con, plan):
    changed = 0
    for profile_id, kind, note in plan:
        old = con.execute("SELECT kind, note FROM profile_note WHERE profile_id=?", (profile_id,)).fetchone()
        if note is None:
            if old is not None:
                con.execute("DELETE FROM profile_note WHERE profile_id=?", (profile_id,))
                changed += 1
        elif old is None or tuple(old) != (kind, note):
            con.execute("""INSERT INTO profile_note (profile_id, kind, note) VALUES (?,?,?)
                           ON CONFLICT (profile_id) DO UPDATE SET kind=excluded.kind, note=excluded.note""", (profile_id, kind, note))
            changed += 1
    return changed, len(plan) - changed


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    here = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--repo", default=os.path.dirname(here))
    ap.add_argument("--db")
    ap.add_argument("--motivation")
    ap.add_argument("--pgp")
    ap.add_argument("--youtube-dates")
    ap.add_argument("--notes")
    ap.add_argument("--dry-run", action="store_true", help="check the files, write nothing")
    a = ap.parse_args()
    repo = os.path.abspath(a.repo)
    db_path = a.db or os.path.join(repo, "data", "personas.sqlite")
    if not os.path.exists(db_path):
        print(f"FATAL: {db_path} does not exist")
        return 2
    sys.path.insert(0, repo)
    from collector.db import migrate

    files, errors, warnings = {}, [], []
    for name, path in (("motivation", a.motivation), ("pgp", a.pgp), ("youtube-dates", a.youtube_dates), ("notes", a.notes)):
        if path:
            try:
                files[name] = json.load(open(path, encoding="utf-8"))
                if not isinstance(files[name], list):
                    errors.append(f"{name}: {path} is not a JSON array")
            except (OSError, ValueError) as error:
                errors.append(f"{name}: cannot read {path}: {error}")
    if errors:
        print("\n".join(["REFUSED, nothing written:"] + [f"  - {e}" for e in errors]))
        return 2

    con = sqlite3.connect(db_path)
    con.row_factory = sqlite3.Row
    try:
        before = {r[1] for r in con.execute("PRAGMA table_info(person)")}
        if "motivation_raw_path" not in before and a.dry_run:
            print("FATAL: migrations 003 and 004 are not both applied; run once without --dry-run first")
            return 2
        con.executescript(open(os.path.join(repo, "db", "schema.sql")).read())
        migrate(con, repo)
        print("migration 003:", "already applied" if "motivation" in before else "applied now")
        print("migration 004:", "already applied" if "motivation_raw_path" in before else "applied now")

        plans = {}
        if "motivation" in files:
            plans["motivation"] = check_motivation(con, files["motivation"], errors, repo)
        if "pgp" in files:
            plans["pgp"] = check_pgp(con, files["pgp"], errors, warnings, repo)
        if "youtube-dates" in files:
            plans["youtube-dates"] = check_youtube_dates(con, files["youtube-dates"], errors)
        if "notes" in files:
            plans["notes"] = check_notes(con, files["notes"], errors, repo)
        for w in warnings:
            print("warning:", w)
        if errors:
            print("\n".join([f"REFUSED, nothing written ({len(errors)} problems):"] + [f"  - {e}" for e in errors]))
            return 2
        if a.dry_run:
            print("dry run: " + ", ".join(f"{k} {len(v)} entries valid" for k, v in plans.items()) if plans else "dry run: no files")
            return 0
        with con:
            if "motivation" in plans:
                print("motivation: %d changed, %d already identical" % write_motivation(con, plans["motivation"]))
            if "pgp" in plans:
                print("pgp: %d written, %d already identical" % write_pgp(con, plans["pgp"]))
            if "youtube-dates" in plans:
                print("youtube-dates: %d filled, %d already identical, %d left alone (a different date is already stored)"
                      % write_youtube_dates(con, plans["youtube-dates"]))
            if "notes" in plans:
                print("notes: %d written or removed, %d already identical" % write_notes(con, plans["notes"]))
        return 0
    finally:
        con.close()


if __name__ == "__main__":
    sys.exit(main())
