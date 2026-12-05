#!/usr/bin/env python3
"""
Prove that the intelosint export loads into the deployed Supabase schema and says what SQLite says.

    validate_intelosint.py [--repo DIR] [--db PATH] [--out DIR] [--seed N] [--sample N]

Runs `python -m collector export-intelosint` (twice, to compare bytes), starts a throwaway Postgres from the local
image postgres:15-alpine (container comp426-intelosint-<random>, random free port on 127.0.0.1, removed at the
end), applies db/intelosint/deployed_schema.sql and checks:

 det  the export is byte-identical when run twice; manifest hashes and counts match the files; no carriage return
 s1   db/intelosint/deployed_schema.sql is the teammate's dump, column by column (types, NULL, defaults, keys, references,
      nothing more); the catalog queries of the README run; an insert that omits a uuid foreign key fails as the README says
 a    01 alone, 02 alone, 01 then 02, 02 then 01 each load with zero errors on a fresh database
 b    loading everything a second time changes no row count, no row content and no row version (xmin, ctid)
 b2   the same with an updated_at trigger on threat_actors and personas; an edited row of ours is restored
 c    row counts per table equal counts computed here from SQLite
 d    no orphan foreign key, no NULL or self link, unique handles and names, excerpts <= 500, posted_at set,
      every avatar_path has a file under avatars/ with that sha256
 e    every qualified handle parses back to a source profile
 f    N personas, links and messages picked with a fixed seed equal their SQLite source field by field
 g    every cyber subject's legal_status_summary is inside its summary verbatim
 h    --handle-mode raw fails on the deployed schema with a unique violation on personas.handle, and loads when
      that constraint is unique (platform, handle)

 One check per mapping rule of docs/DATA-STANDARD.md section 9.4 to 9.6 (all rows, not a sample):
 r1   personas.last_seen is empty for every profile read from an Internet Archive copy, a date for the other public ones
 r2   the lines the subject wrote (Display name, Bio, Location, Website) have no e-mail address and no phone-like
      number, and nothing else of them changed; no e-mail address in any other line, rationale or summary
 r2n  a copy of the database with texts the rules must handle (numbers after and inside web addresses, %2B, digits of
      other scripts, spelled-out e-mail, a bio that imitates other lines, CR, emoji at the cut, a time zone) exports as written here
 r2b  message excerpts are verbatim (only cut to 500 UTF-16 code units)
 r3   threat_actors.updated_at = person.updated_at, or created_at where that is NULL; never NULL
 r4   every summary equals this file's own rendering, including the motivation sentence for the basis
 r4n  the exporter refuses a motivation without basis/quote/source or with a basis the legal status does not allow
 r4e  every motivation quote is in the text of its saved source page
 r5   metadata.is_pinned is true exactly on the posts that are their profile's pinned post
 r6   every notes text equals this file's own rendering (wording of rows that were not collected)
 r6b  handle, profile_url and first_seen of every persona (LinkedIn handle form, declared URL, UTC date)
 r6c  every cyber-cohort account is reached by a declared link or says in its notes why it is listed; the exporter
      refuses one that has neither
 r7   teardown: on top of unrelated hand-entered rows, load then tear down leaves exactly those rows (pg_dump
      identical); one file can be torn down without the other; a key that somebody else still uses stays; a foreign
      row that points at ours stops the teardown, with the foreign keys as dumped and as his documentation has them,
      also when that row is being inserted by another session while the teardown runs (r7f)
 r8a  a pre-existing row that collides on threat_actors.name, personas.handle or pgp_keys.fingerprint makes the load
      file fail as a whole; pg_dump is identical before and after, with and without ON_ERROR_STOP
 r8b  loading on top of unrelated rows does not rewrite them (same xmin, ctid and content)
 r8c  persona_links: the files need nothing stricter than unique (source, target, link_type); with a stricter rule a
      file stops as a whole and nothing is written
 r9a  PGP keys hang on the personas the enrichment names, fingerprints are 40 uppercase hex and are the fingerprint
      of the stored key, armored_key is byte-identical to the saved key file; the saved proof page shows the key; a
      proof page on another host is linked from the profile's own saved page; every key's expiry is reported
 r9b  the YouTube posts dated from the channel feed are exported with posted_at_source rss_published
 r9c  every post that is not exported is listed in the manifest with a reason
 r10  the README's numbers equal the numbers computed here, and it names every file and command
 r11  a newer export after an older one: with the old teardown first the result equals a fresh load; without it a
      renamed row stays or the file stops on our own older row, as the README says

Everything on the SQLite side is computed here with this file's own SQL and its own copy of the mapping rules
(docs/DATA-STANDARD.md section 9); the exporter is only run, never imported. Exit code 1 on any failure.
"""
import argparse, base64, datetime as dt, gzip, hashlib, html, json, os, random, re, secrets, shutil, signal, socket, sqlite3
import subprocess, sys, tempfile, time, uuid
from urllib.parse import quote

IMAGE = "postgres:15-alpine"
FILES = ("01_threat_actors.sql", "02_public_figures.sql")
TEARDOWN = {FILES[0]: "91_teardown_threat_actors.sql", FILES[1]: "92_teardown_public_figures.sql"}
GROUP = {FILES[0]: "per.cohort IN ('cyber_attributed','cyber_reformed','cyber_group')", FILES[1]: "per.cohort = 'public_figure'"}
TABLES = ("threat_actors", "personas", "pgp_keys", "persona_pgp_keys", "persona_links", "messages")
EVERY_TABLE = tuple(f"public.{t}" for t in TABLES) + ("public.profiles", "public.watchlist", "auth.users")
NS = uuid.uuid5(uuid.NAMESPACE_URL, "https://github.com/OwenMcAllister/intelosint")
DISPLAY = {"x": "X", "instagram": "Instagram", "youtube": "YouTube", "telegram": "Telegram", "twitch": "Twitch",
           "tiktok": "TikTok", "website": "Website", "facebook": "Facebook", "discord": "Discord", "vk": "VK",
           "linkedin": "LinkedIn", "bluesky": "Bluesky", "kick": "Kick", "linktree": "Linktree", "mastodon": "Mastodon",
           "taplink": "Taplink", "bip": "BiP", "gettr": "GETTR", "github": "GitHub", "kwai": "Kwai",
           "nsosyal": "NSosyal", "snapchat": "Snapchat", "truth_social": "Truth Social", "alias": "Official-record alias"}
DECLARED = {"platform_verified_link", "self_declared_website_field", "self_declared_bio_url", "about_panel",
            "linktree", "hub_website", "post_link"}
HEURISTIC = {"same_handle", "same_display_name", "same_avatar_phash"}
LINKABLE = """l.from_profile_id <> l.to_profile_id AND a.platform NOT IN ('official_record','alias')
              AND b.platform NOT IN ('official_record','alias')"""
LINK_FROM = """FROM link l JOIN profile a ON a.profile_id = l.from_profile_id JOIN profile b ON b.profile_id = l.to_profile_id
               JOIN person per ON per.person_id = a.person_id"""
DATED = """(o.posted_at IS NOT NULL OR (p.platform = 'x' AND o.platform_post_id <> '' AND o.platform_post_id NOT GLOB '*[^0-9]*'
            AND CAST(o.platform_post_id AS INTEGER) >= 34359738368))"""
EXPECTED_SQL = {
    "threat_actors": "SELECT count(*) FROM person per WHERE {g}",
    "personas": "SELECT count(*) FROM profile p JOIN person per USING(person_id) WHERE p.platform <> 'official_record' AND {g}",
    "pgp_keys": """SELECT count(DISTINCT k.pgp_key_id) FROM profile_pgp_key k JOIN profile p USING(profile_id)
                   JOIN person per USING(person_id) WHERE p.platform <> 'official_record' AND {g}""",
    "persona_pgp_keys": """SELECT count(*) FROM profile_pgp_key k JOIN profile p USING(profile_id)
                           JOIN person per USING(person_id) WHERE p.platform <> 'official_record' AND {g}""",
    "persona_links": f"""SELECT count(*) FROM (SELECT DISTINCT l.from_profile_id, l.to_profile_id,
                           CASE WHEN l.edge_type LIKE 'same!_%' ESCAPE '!' THEN 'other' ELSE 'profile_cross_link' END
                         {LINK_FROM} WHERE {LINKABLE} AND {{g}})""",
    "messages": f"""SELECT count(*) FROM post o JOIN profile p USING(profile_id) JOIN person per USING(person_id)
                    WHERE p.platform <> 'official_record' AND {DATED} AND {{g}}""",
}
# ---- this file's own copy of the rules added on 2026-12-03 (DATA-STANDARD 9.4 to 9.6)
ARCHIVED = """(lower(p.source_url) LIKE '%web.archive.org%' OR lower(p.source_url) LIKE '%wayback%'
               OR lower(p.source_method) LIKE '%web.archive.org%' OR lower(p.source_method) LIKE '%wayback%')"""
CONTACT = "[contact removed]"
NOT_COLLECTED = "Collection: declared by the subject on another page; profile data not collected."
ADJUDICATED = ("convicted", "pleaded_guilty")
MOTIVATION = {
    "official_adjudicated": ' Motivation: {value}, stated in an official record of a plea, conviction or sentencing: "{quote}" Source: {url}',
    "official_statement": ' Motivation: {value}, alleged by the government and not adjudicated: "{quote}" Source: {url}',
    "self_described": ' Motivation: {value}, by the group\'s own description: "{quote}" Source: {url}',
}
# anything shaped like name@host.tld; no "/" on either side, so "https://site/@name.x" (a profile link) is not one
_WORD = r"[^\s@<>()\[\]{}:;,/]+"
MAILBOX = re.compile(_WORD + "@" + _WORD + r"\.[^\W\d_]{2,}")
# the same written out: name(at)host(dot)tld, name [at] host.tld
SPELLED = re.compile(_WORD + r"\s*[(\[{<]\s*(?:at|@)\s*[)\]}>]\s*" + r"[^\s@<>()\[\]{}:;,/.]+"
                     + r"(?:\s*(?:[(\[{<]\s*(?:dot|\.)\s*[)\]}>]|\.)\s*[^\s@<>()\[\]{}:;,/.]+)+", re.IGNORECASE)
_GAP = "    .()\\-‐-―−"                      # what may stand between the digits of one number
DIGIT_RUN = re.compile(r"\d(?:[" + _GAP + r"]*\d)*")
PHONE_GAP = re.compile(r"[+＋]?[\d(][\d" + _GAP + r"]*\d")
PHONE_LINK = re.compile(r"(?:wa\.me/|t\.me/|phone=|number=|tel=)(?:%2B|\+)?$", re.IGNORECASE)
PHONE_IN_LINK = re.compile(r"(?:wa\.me/|t\.me/|phone=|number=|tel=)(?:%2B|\+|＋)?(\d[\d.()\-]*)", re.IGNORECASE)
REDACTED_LINES = ("Display name", "Bio", "Location", "Website")           # the lines of the notes that the subject wrote
PUBLIC_FIGURE = "Public figure ({category}). Not a threat actor: included as a benchmark subject for cross-platform account linking."
# ---- the teammate's schema dump, as he sent it: table -> [(column, type, nullable, default)], then keys and references.
# deployed_schema.sql is compared with this, column by column (check s1). USER-DEFINED and ARRAY are what the dump prints.
UUID, NOW = "gen_random_uuid()", "now()"
DUMP = {
    "personas": [("created_at", "timestamp with time zone", False, NOW), ("actor_id", "uuid", True, None), ("platform", "text", False, None),
                 ("handle", "text", False, None), ("profile_url", "text", True, None), ("avatar_source_url", "text", True, None),
                 ("first_seen", "date", True, None), ("last_seen", "date", True, None), ("notes", "text", True, None),
                 ("updated_at", "timestamp with time zone", True, None), ("id", "uuid", False, None), ("avatar_path", "text", True, None),
                 ("avatar_sha256", "text", True, None)],
    "threat_actors": [("id", "uuid", False, UUID), ("name", "text", False, None), ("summary", "text", True, None),
                      ("motivation", "USER-DEFINED", False, "'unknown'::actor_motivation"), ("created_at", "timestamp with time zone", False, NOW),
                      ("updated_at", "timestamp with time zone", True, None), ("aliases", "ARRAY", False, None)],
    "profiles": [("id", "uuid", False, UUID), ("username", "text", False, None), ("is_admin", "boolean", False, "false"),
                 ("created_at", "timestamp with time zone", False, NOW)],
    "pgp_keys": [("id", "uuid", False, UUID), ("fingerprint", "text", False, None), ("armored_key", "text", True, None),
                 ("created_at", "timestamp with time zone", False, NOW)],
    "persona_pgp_keys": [("pgp_key_id", "uuid", False, UUID), ("proof", "USER-DEFINED", False, None), ("proof_url", "text", True, None),
                         ("created_at", "timestamp with time zone", False, NOW), ("persona_id", "uuid", False, None)],
    "persona_links": [("id", "uuid", False, UUID), ("source_persona_id", "uuid", True, UUID), ("target_persona_id", "uuid", True, UUID),
                      ("link_type", "USER-DEFINED", False, None), ("rationale", "text", False, None), ("evidence_url", "text", True, None),
                      ("created_at", "timestamp with time zone", False, NOW)],
    "messages": [("id", "uuid", False, UUID), ("persona_id", "uuid", False, UUID), ("posted_at", "timestamp with time zone", False, None),
                 ("url", "text", True, None), ("excerpt", "text", True, None), ("is_pgp_signed", "boolean", False, "false"),
                 ("signing_key_id", "uuid", True, UUID), ("metadata", "jsonb", False, "'{}'::jsonb"),
                 ("created_at", "timestamp with time zone", False, NOW)],
    "watchlist": [("user_id", "uuid", False, UUID), ("actor_id", "uuid", True, UUID), ("note", "text", True, None),
                  ("created_at", "timestamp with time zone", False, NOW)],
}
DUMP_KEYS = {  # table -> (primary key columns, single-column UNIQUE, {column: referenced table.column})
    "personas": (("id",), ("handle",), {"actor_id": "public.threat_actors.id"}),
    "threat_actors": (("id",), ("name",), {}),
    "profiles": (("id",), ("username",), {"id": "auth.users.id"}),
    "pgp_keys": (("id",), ("fingerprint",), {}),
    "persona_pgp_keys": (("persona_id", "pgp_key_id"), (), {"pgp_key_id": "public.pgp_keys.id", "persona_id": "public.personas.id"}),
    "persona_links": (("id",), (), {"source_persona_id": "public.personas.id", "target_persona_id": "public.personas.id"}),
    "messages": (("id",), (), {"persona_id": "public.personas.id", "signing_key_id": "public.pgp_keys.id"}),
    "watchlist": (("user_id",), (), {"user_id": "public.profiles.id", "actor_id": "public.threat_actors.id"}),
}
DUMP_ENUMS = {"actor_motivation": ["financial", "espionage", "hacktivism", "unknown"],
              "link_type": ["shared_pgp_key", "signed_message", "profile_cross_link", "shared_onion_service", "other"],
              "key_proof": ["posted_on_profile", "signed_message", "keyserver_only"]}
# the three catalog queries the README asks the teammate to run before the first load
CATALOG = ["select conrelid::regclass, conname, pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace;",
           "select indexdef from pg_indexes where schemaname = 'public';",
           "select tgrelid::regclass, pg_get_triggerdef(oid) from pg_trigger where not tgisinternal;"]
# an updated_at trigger of the usual Supabase kind (moddatetime); triggers are not in the dump
TOUCH_TRIGGER = """
CREATE FUNCTION public.touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
CREATE TRIGGER touch BEFORE {when} ON public.threat_actors FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
CREATE TRIGGER touch BEFORE {when} ON public.personas FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
"""
# ---- rows a teammate could have typed into his own tables before our files arrive (fixed version-4 ids)
HAND = {"user": "11111111-1111-4111-8111-111111111111", "actor": "22222222-2222-4222-8222-222222222222",
        "persona_a": "33333333-3333-4333-8333-333333333331", "persona_b": "33333333-3333-4333-8333-333333333332",
        "key": "44444444-4444-4444-8444-444444444444", "link": "55555555-5555-4555-8555-555555555555",
        "message": "66666666-6666-4666-8666-666666666666", "fingerprint": "0123456789ABCDEF0123456789ABCDEF01234567"}
SEED = f"""
INSERT INTO auth.users (id) VALUES ('{HAND["user"]}');
INSERT INTO public.profiles (id, username, is_admin, created_at) VALUES ('{HAND["user"]}', 'hand_entered_admin', true, '2026-11-01T10:00:00Z');
INSERT INTO public.threat_actors (id, name, summary, motivation, created_at, updated_at, aliases)
  VALUES ('{HAND["actor"]}', 'Hand-entered actor', 'Typed into the app by an admin.', 'espionage', '2026-11-01T10:01:00Z', '2026-11-02T08:00:00Z', ARRAY['HEA', 'hand entered']);
INSERT INTO public.personas (id, actor_id, platform, handle, profile_url, first_seen, last_seen, notes, created_at, updated_at)
  VALUES ('{HAND["persona_a"]}', '{HAND["actor"]}', 'XSS forum', 'hand_entered_one', 'https://example.invalid/u/one', '2020-01-01', '2026-10-31', 'typed by hand', '2026-11-01T10:02:00Z', '2026-11-01T10:02:00Z'),
         ('{HAND["persona_b"]}', NULL, 'Telegram', 'hand_entered_two', NULL, NULL, NULL, NULL, '2026-11-01T10:03:00Z', NULL);
INSERT INTO public.pgp_keys (id, fingerprint, armored_key, created_at) VALUES ('{HAND["key"]}', '{HAND["fingerprint"]}', NULL, '2026-11-01T10:04:00Z');
INSERT INTO public.persona_pgp_keys (persona_id, pgp_key_id, proof, proof_url, created_at)
  VALUES ('{HAND["persona_a"]}', '{HAND["key"]}', 'signed_message', 'https://example.invalid/proof', '2026-11-01T10:05:00Z');
INSERT INTO public.persona_links (id, source_persona_id, target_persona_id, link_type, rationale, evidence_url, created_at)
  VALUES ('{HAND["link"]}', '{HAND["persona_a"]}', '{HAND["persona_b"]}', 'shared_pgp_key', 'Both sign with the same key.', NULL, '2026-11-01T10:06:00Z');
INSERT INTO public.messages (id, persona_id, posted_at, url, excerpt, is_pgp_signed, signing_key_id, metadata, created_at)
  VALUES ('{HAND["message"]}', '{HAND["persona_a"]}', '2026-10-30T12:00:00Z', 'https://example.invalid/post/1', 'hand-entered post', true, '{HAND["key"]}', '{{"client": "hand"}}', '2026-11-01T10:07:00Z');
INSERT INTO public.watchlist (user_id, actor_id, note, created_at) VALUES ('{HAND["user"]}', '{HAND["actor"]}', 'my own note', '2026-11-01T10:08:00Z');
"""
SEED_ROWS = {"threat_actors": 1, "personas": 2, "pgp_keys": 1, "persona_pgp_keys": 1, "persona_links": 1, "messages": 1}


def run(args, **kw):
    return subprocess.run(args, capture_output=True, **kw)


def instant(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None


def uid(text):
    return str(uuid.uuid5(NS, text))


def tree_hash(root):
    out = {}
    for base, _, names in os.walk(root):
        for name in names:
            path = os.path.join(base, name)
            out[os.path.relpath(path, root)] = hashlib.sha256(open(path, "rb").read()).hexdigest()
    return out


def openpgp_v4_fingerprint(armored):
    """Fingerprint of the first packet of an ASCII-armored public key block (RFC 4880 12.2), computed here."""
    lines = armored.strip().splitlines()
    if not lines or not lines[0].startswith("-----BEGIN PGP PUBLIC KEY BLOCK-----"):
        raise ValueError("not an armored public key block")
    blank = next(i for i, line in enumerate(lines) if not line.strip())          # end of the armor headers
    body = [line.strip() for line in lines[blank + 1:] if not line.startswith(("-----END", "="))]
    data = base64.b64decode("".join(body))
    first = data[0]
    if first & 0x40:                                                             # new packet format
        tag, length = first & 0x3F, data[1]
        if length < 192:
            start = 2
        elif length < 224:
            length, start = ((length - 192) << 8) + data[2] + 192, 3
        else:
            length, start = int.from_bytes(data[2:6], "big"), 6
    else:                                                                        # old packet format
        tag, size = (first >> 2) & 0x0F, {0: 1, 1: 2, 2: 4}[first & 3]
        length, start = int.from_bytes(data[1:1 + size], "big"), 1 + size
    packet = data[start:start + length]
    if tag != 6 or packet[0] != 4:
        raise ValueError(f"first packet has tag {tag}, version {packet[0]}; expected a version 4 public key")
    return hashlib.sha1(b"\x99" + len(packet).to_bytes(2, "big") + packet).hexdigest().upper()


def lf(text):
    """Exported text holds no NUL and no carriage return: CRLF and a lone CR are written as LF."""
    return text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n") if isinstance(text, str) else text


def units(text):
    """Length in UTF-16 code units, which is what JavaScript's String.length reports."""
    return len(text.encode("utf-16-le")) // 2


def cut_excerpt(text):
    """DATA-STANDARD 9.4: at most 500 UTF-16 code units, the last one an ellipsis when the text was longer."""
    text = lf(text)
    if text is None or units(text) <= 500:
        return text
    kept = text
    while units(kept) > 499:
        kept = kept[:-1]
    return kept + "…"


def digits(text):
    return sum(ch.isdecimal() for ch in text)


def saved_file(repo, path):
    """Text of a saved evidence file (gunzipped when its first bytes say gzip); None when it is not there."""
    full = os.path.join(repo, path) if path else None
    if not full or not os.path.isfile(full):
        return None
    data = open(full, "rb").read()
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    return data.decode("utf-8", errors="replace")


def readable(source):
    """A page as its reader sees it: tags dropped, character references decoded, white space collapsed."""
    return " ".join(html.unescape(re.sub(r"<[^>]*>", "", source)).split())


def openpgp_dates(armored):
    """-> (creation time, expiry time or None, fingerprint) of the primary key, read from the key block (RFC 4880).

    The expiry is 'key expiration time' (subpacket 9, seconds after creation) of the newest self-signature that
    precedes the first subkey. Written here independently of the exporter; check r9a also asks gpg when it is installed.
    """
    lines = armored.strip().splitlines()
    blank = next(i for i, line in enumerate(lines) if not line.strip())
    data = base64.b64decode("".join(line.strip() for line in lines[blank + 1:] if not line.startswith(("-----END", "="))))
    packets, at = [], 0
    while at < len(data):
        first = data[at]
        if first & 0x40:
            tag, size = first & 0x3F, data[at + 1]
            if size < 192:
                start = at + 2
            elif size < 224:
                size, start = ((size - 192) << 8) + data[at + 2] + 192, at + 3
            else:
                size, start = int.from_bytes(data[at + 2:at + 6], "big"), at + 6
        else:
            tag, width = (first >> 2) & 0x0F, {0: 1, 1: 2, 2: 4}[first & 3]
            size, start = int.from_bytes(data[at + 1:at + 1 + width], "big"), at + 1 + width
        packets.append((tag, data[start:start + size]))
        at = start + size
    key = packets[0][1]
    if packets[0][0] != 6 or key[0] != 4:
        raise ValueError("the block does not start with a version 4 public key")
    fingerprint = hashlib.sha1(b"\x99" + len(key).to_bytes(2, "big") + key).hexdigest().upper()
    created, best = int.from_bytes(key[1:5], "big"), None

    def area(raw):
        out, at = {}, 0
        while at < len(raw):
            size, head = raw[at], 1
            if 192 <= size < 255:
                size, head = ((size - 192) << 8) + raw[at + 1] + 192, 2
            elif size == 255:
                size, head = int.from_bytes(raw[at + 1:at + 5], "big"), 5
            out.setdefault(raw[at + head] & 0x7F, raw[at + head + 1:at + head + size])
            at += head + size
        return out
    for tag, body in packets[1:]:
        if tag == 14:
            break
        if tag != 2 or body[0] != 4 or body[1] not in (0x10, 0x11, 0x12, 0x13, 0x1F):
            continue
        n = int.from_bytes(body[4:6], "big")
        hashed = area(body[6:6 + n])
        m = int.from_bytes(body[6 + n:8 + n], "big")
        loose = area(body[8 + n:8 + n + m])
        signer = (hashed.get(33) or loose.get(33) or b"\x00")[1:].hex().upper() or (hashed.get(16) or loose.get(16) or b"").hex().upper()
        if not signer or not fingerprint.endswith(signer) or 2 not in hashed:
            continue
        when = int.from_bytes(hashed[2], "big")
        if best is None or when >= best[0]:
            best = (when, int.from_bytes(hashed.get(9, b""), "big"))
    if best is None:
        raise ValueError("no self-signature")
    moment = lambda seconds: dt.datetime.fromtimestamp(seconds, dt.timezone.utc)
    return moment(created), moment(created + best[1]) if best[1] else None, fingerprint


def mailboxes(text):
    """E-mail addresses in a text, also spelled with (at); '@user@server' is a fediverse account and does not count."""
    plain = [m for m in MAILBOX.finditer(text or "") if text[max(m.start() - 1, 0):m.start()] != "@"]
    return plain + list(SPELLED.finditer(text or ""))


def glued(text, start, end):
    """True when text[start:end], a digit run, touches a letter, digit, '_' or follows '@' (and is not a %2B number)."""
    before, after = text[max(start - 1, 0):start], text[end:end + 1]
    encoded_plus = text[:start].lower().endswith("%2b")
    return (before.isalnum() and not encoded_plus) or before in ("_", "@") or after.isalnum() or after == "_"


def address_like(token):
    return "/" in token or "www." in token.lower()


def inside_word_or_address(text, start, end):
    """True when text[start:end], a digit run, is glued to a letter or is part of a web address that is not a phone link."""
    token = text[max((m.end() for m in re.finditer(r"\s", text[:start])), default=0):start]
    return glued(text, start, end) or (address_like(token) and not PHONE_LINK.search(token))


def numbers_left(text):
    """-> (digit runs of 7 or more that the rule should have removed, runs that it rightly keeps).

    A web address ends at white space, so a number that follows an address is judged on its own; inside an address
    only the phone-link forms (wa.me/<n>, phone=<n>, ...) count as numbers.
    """
    left, kept, masked = 0, 0, []
    for token in re.split(r"(\s+)", text):
        if not token.isspace() and address_like(token):
            found = [m for m in PHONE_IN_LINK.finditer(token) if digits(m.group(1)) >= 7]
            left += len(found)
            kept += sum(1 for m in DIGIT_RUN.finditer(token) if digits(m.group(0)) >= 7) - len(found)
            masked.append("|" * len(token))
        else:
            masked.append(token)
    flat = "".join(masked)
    for hit in DIGIT_RUN.finditer(flat):
        if digits(hit.group(0)) >= 7:
            if glued(flat, hit.start(), hit.end()):
                kept += 1
            else:
                left += 1
    return left, kept


def bio_changes(source, exported):
    """-> (problems, e-mail addresses removed, phone-like runs removed, fediverse handles kept, numbers kept).

    Does not repeat the exporter's patterns. It checks what must hold afterwards: the exported text is the source text
    with nothing but e-mail addresses and phone-like digit runs cut out, no such thing is left in it, and what the
    rule keeps (a fediverse handle "@user@server", a number inside a word or a web address) was not cut out.
    """
    problems, emails, phones, handles = [], 0, 0, 0
    pieces = exported.split(CONTACT)
    found = re.fullmatch("(.+?)".join(re.escape(piece) for piece in pieces), source, re.DOTALL)
    if found is None:
        return [f"the text differs from the source outside {CONTACT}: {exported!r:.80}"], 0, 0, 0, 0
    for number, gap in enumerate(found.groups(), 1):
        start, end = found.span(number)
        if MAILBOX.fullmatch(gap) or SPELLED.fullmatch(gap):
            emails += 1
            if source[max(start - 1, 0):start] == "@":
                problems.append("a fediverse handle (@user@server) was removed as if it were an e-mail address")
        elif PHONE_GAP.fullmatch(gap) and digits(gap) >= 7:
            phones += 1
            if inside_word_or_address(source, start, end):
                problems.append(f"a number inside a word or web address was removed (offset {start})")
        else:
            problems.append(f"{gap!r:.60} was removed but is neither an e-mail address nor a phone-like number")
    for hit in MAILBOX.finditer(exported):
        if exported[max(hit.start() - 1, 0):hit.start()] == "@":
            handles += 1                                     # "@user@server" is a fediverse account, kept on purpose
        else:
            problems.append(f"an e-mail address is still there ({len(hit.group(0))} characters at offset {hit.start()})")
    if SPELLED.search(exported):
        problems.append("an e-mail address spelled with (at) is still there")
    left, kept = numbers_left(exported)
    if left:
        problems.append(f"{left} run(s) of 7 or more digits are still there")
    return problems, emails, phones, handles, kept


class Postgres:
    def __init__(self, schema_path):
        self.name = "comp426-intelosint-" + secrets.token_hex(4)
        self.schema = open(schema_path, "rb").read()
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.started = False

    def start(self):
        if run(["docker", "image", "inspect", IMAGE]).returncode != 0:
            raise RuntimeError(f"local docker image {IMAGE} is missing (it is never pulled from here)")
        p = run(["docker", "run", "-d", "--pull", "never", "--name", self.name, "-e", "POSTGRES_PASSWORD=" + secrets.token_hex(12),
                 "-p", f"127.0.0.1:{self.port}:5432", IMAGE])
        if p.returncode != 0:
            raise RuntimeError("docker run failed: " + p.stderr.decode().strip())
        self.started = True
        deadline = time.time() + 90
        while time.time() < deadline:
            # TCP inside the container: the image's first-start server listens on the unix socket only
            ok = run(["docker", "exec", self.name, "psql", "-X", "-h", "127.0.0.1", "-U", "postgres", "-Atc", "SELECT 1"])
            if ok.returncode == 0 and ok.stdout.strip() == b"1":
                with socket.socket() as s:
                    s.settimeout(2)
                    if s.connect_ex(("127.0.0.1", self.port)) == 0:
                        return
            time.sleep(0.5)
        raise RuntimeError("Postgres did not become ready in 90 s")

    def stop(self):
        if self.started:
            run(["docker", "rm", "-f", "-v", self.name])
            self.started = False

    def psql(self, db, sql, stop=True):
        """Feed SQL text (bytes or str) to psql on stdin; stop=True stops at the first error. -> (returncode, stderr)"""
        data = sql if isinstance(sql, bytes) else sql.encode()
        p = run(["docker", "exec", "-i", "-e", "PGTZ=UTC", self.name, "psql", "-X", "-q"] + (["-v", "ON_ERROR_STOP=1"] if stop else [])
                + ["-h", "127.0.0.1", "-U", "postgres", "-d", db], input=data)
        return p.returncode, p.stderr.decode(errors="replace").strip()

    def spawn(self, db, sql=None, stop=True):
        """A psql session of its own that runs beside the others. With sql: it runs that and ends. Without: it stays
        open and takes statements on .stdin until .stdin is closed."""
        p = subprocess.Popen(["docker", "exec", "-i", "-e", "PGTZ=UTC", self.name, "psql", "-X", "-q"] + (["-v", "ON_ERROR_STOP=1"] if stop else [])
                             + ["-h", "127.0.0.1", "-U", "postgres", "-d", db], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if sql is not None:
            p.stdin.write(sql if isinstance(sql, bytes) else sql.encode())
            p.stdin.close()
            p.stdin = None                                   # communicate() must not touch the closed pipe
        return p

    def waiting(self, db, kind):
        """How many sessions of this database wait for a lock of that kind ('relation', 'advisory', ...)."""
        return self.query(db, f"""SELECT count(*) AS n FROM pg_locks WHERE NOT granted AND locktype = '{kind}'
                                  AND database = (SELECT oid FROM pg_database WHERE datname = current_database())""")[0]["n"]

    def query(self, db, sql):
        """Rows of a SELECT as a list of dicts."""
        p = run(["docker", "exec", "-i", "-e", "PGTZ=UTC", self.name, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1",
                 "-h", "127.0.0.1", "-U", "postgres", "-d", db],
                input=f"SELECT coalesce(json_agg(q), '[]'::json) FROM ({sql}) q;".encode())
        if p.returncode != 0:
            raise RuntimeError("query failed: " + p.stderr.decode(errors="replace").strip())
        return json.loads(p.stdout.decode())

    def must(self, db, sql, what):
        rc, err = self.psql(db, sql)
        if rc != 0 or "ERROR" in err:
            raise RuntimeError(f"{what} in database {db}: {err[-300:]}")

    def fresh(self, db, extra=None):
        self.must("postgres", f"CREATE DATABASE {db};", "CREATE DATABASE")
        self.must(db, self.schema, "deployed schema")
        if extra:
            self.must(db, extra, "preparation")
        return db

    def clone(self, template, db, extra=None):
        self.must("postgres", f"CREATE DATABASE {db} TEMPLATE {template};", "CREATE DATABASE")
        if extra:
            self.must(db, extra, "preparation")
        return db

    def dump(self, db):
        """pg_dump of schema and data as text; the per-run \\restrict token lines of newer pg_dump versions are dropped."""
        p = run(["docker", "exec", self.name, "pg_dump", "-h", "127.0.0.1", "-U", "postgres", "--no-owner", "-d", db])
        if p.returncode != 0:
            raise RuntimeError("pg_dump failed: " + p.stderr.decode(errors="replace").strip())
        return b"\n".join(line for line in p.stdout.split(b"\n") if not line.startswith((b"\\restrict", b"\\unrestrict")))

    def counts(self, db):
        row = self.query(db, "SELECT " + ", ".join(f"(SELECT count(*) FROM public.{t}) AS {t}" for t in TABLES))[0]
        return {t: row[t] for t in TABLES}

    def fingerprint(self, db, tables=tuple(f"public.{t}" for t in TABLES)):
        """count and md5 of the ordered text dump of every listed table."""
        parts = [f"""(SELECT count(*) || ':' || md5(coalesce(string_agg(r, E'\\n' ORDER BY r), ''))
                      FROM (SELECT t::text AS r FROM {t} t) s) AS "{t}\"""" for t in tables]
        return self.query(db, "SELECT " + ", ".join(parts))[0]

    def state(self, db):
        return self.fingerprint(db, EVERY_TABLE)

    def physical(self, db):
        """Every row of every table with its xmin and ctid: an UPDATE, even one that writes the same values, changes them."""
        parts = [f"SELECT '{t}' AS tbl, t.xmin::text AS xmin, t.ctid::text AS ctid, t::text AS content FROM {t} t" for t in EVERY_TABLE]
        return {(r["tbl"], r["xmin"], r["ctid"], r["content"]) for r in self.query(db, " UNION ALL ".join(parts))}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    here = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--repo", default=os.path.dirname(here))
    ap.add_argument("--db", help="SQLite database (default <repo>/data/personas.sqlite)")
    ap.add_argument("--out", help="export directory to (re)generate and validate (default <repo>/dist/intelosint)")
    ap.add_argument("--seed", type=int, default=426)
    ap.add_argument("--sample", type=int, default=25)
    a = ap.parse_args()
    repo = os.path.abspath(a.repo)
    db_path = os.path.abspath(a.db or os.path.join(repo, "data", "personas.sqlite"))
    out = os.path.abspath(a.out or os.path.join(repo, "dist", "intelosint"))
    lite = sqlite3.connect(f"file:{quote(db_path)}?mode=ro", uri=True)
    lite.row_factory = sqlite3.Row
    results = []

    def check(key, title, fn):
        try:
            problems, detail = fn()
        except Exception as error:                        # a crashed check is a failed check
            problems, detail = [f"{type(error).__name__}: {error}"], ""
        results.append((key, title, not problems, detail if not problems else "; ".join(str(p) for p in problems[:4])
                        + (f" (+{len(problems) - 4} more)" if len(problems) > 4 else "")))
        return not problems

    def exporter(target, mode, database):
        return run([sys.executable, "-m", "collector", "export-intelosint", "--out", target, "--handle-mode", mode, "--db", database],
                   cwd=repo)

    def export(target, mode):
        p = exporter(target, mode, db_path)
        if p.returncode != 0:
            raise RuntimeError("exporter failed: " + (p.stdout + p.stderr).decode(errors="replace").strip()[-600:])

    def sql_file(directory, name):
        return open(os.path.join(directory, name), "rb").read()

    def one(sql, *args):
        return lite.execute(sql, args).fetchone()[0]

    expected = {name: {t: lite.execute(EXPECTED_SQL[t].format(g=GROUP[name])).fetchone()[0] for t in TABLES} for name in FILES}
    relation_rows = lite.execute("""SELECT r.*, a.display_name AS src, b.display_name AS dst, b.aliases_json AS dst_aliases,
            a.slug AS src_slug,b.slug AS dst_slug,a.cohort AS src_cohort,b.cohort AS dst_cohort,
            p.person_id AS owner,p.platform,p.canonical_url,p.raw_blob_path
        FROM actor_relation r JOIN person a ON a.person_id=r.from_person_id
        JOIN person b ON b.person_id=r.to_person_id JOIN profile p ON p.profile_id=r.record_profile_id
        ORDER BY r.relation_id""").fetchall()

    def relation_endpoint(person, name, term):
        row = lite.execute("""SELECT handle_normalized FROM profile WHERE person_id=? AND platform='alias'
            ORDER BY (handle=?) DESC, (handle=?) DESC, handle LIMIT 1""", (person, term, name)).fetchone()
        return uid("persona:alias:" + row[0]) if row else None

    relations, missing_alias = {}, []
    for r in relation_rows:
        source = relation_endpoint(r["from_person_id"], r["src"], r["src"])
        target = relation_endpoint(r["to_person_id"], r["dst"], r["matched_term"])
        if source and target:
            relations[uid(f"relation:{source}:{target}")] = (r, source, target)
            expected[FILES[0]]["persona_links"] += 1
        else:
            missing_alias.append(r["relation_id"])
    both = {t: expected[FILES[0]][t] + expected[FILES[1]][t] for t in TABLES}
    # independent index: persona id -> source profile
    profiles = {}
    for row in lite.execute(f"""SELECT p.*, per.slug, per.cohort, {ARCHIVED} AS archived,
                                       CASE WHEN p.platform = 'tiktok' AND json_valid(p.raw_json) THEN json_extract(p.raw_json, '$.statsV2.followerCount') END AS payload_followers
                                FROM profile p JOIN person per USING(person_id)"""):
        profiles[uid(f"persona:{row['platform']}:{row['handle_normalized']}")] = row
    exported_profiles = {i: s for i, s in profiles.items() if s["platform"] != "official_record"}
    utc = dt.timezone.utc

    # ---- this file's own copy of the rules of 9.4 that need more than one row
    def shown(s):
        """The exported handle: a LinkedIn handle is written without the 'in/' or 'company/' part of its URL."""
        return re.sub(r"^(?:in|company)/(?=.)", "", s["handle"], flags=re.IGNORECASE) if s["platform"] == "linkedin" else s["handle"]

    declared_edges = [r for r in lite.execute(f"SELECT l.* {LINK_FROM} WHERE {LINKABLE} ORDER BY l.confidence DESC, l.link_id") if r["edge_type"] in DECLARED]
    reached = {i for r in declared_edges for i in (r["from_profile_id"], r["to_profile_id"])}   # profiles a declared link touches

    def page(url):
        """Two spellings of one page: scheme, www., query, fragment, a final slash and letter case do not count; twitter.com is x.com."""
        url = re.split(r"[?#]", re.sub(r"^www\.", "", re.sub(r"^[a-z][a-z0-9+.\-]*://", "", url.strip().lower())))[0].rstrip("/")
        return re.sub(r"^twitter\.com(?=/|$)", "x.com", url)

    def expected_url(s):
        """profile_url: canonical_url; a row we did not collect takes the declared URL when the stored one is another page."""
        if s["platform"] == "alias":
            return None
        told = [r["to_url"] for r in declared_edges if r["to_profile_id"] == s["profile_id"]]
        if s["visibility"] != "not_collected" or not told or any(page(u) == page(s["canonical_url"]) for u in told):
            return s["canonical_url"]
        return told[0]

    def expected_first_seen(s):
        """The UTC date of a creation time that carries a time zone; of anything else the date as written."""
        value = s["account_created_at"]
        if not value:
            return None
        try:
            moment = instant(value) if len(value) > 10 else None
        except ValueError:
            moment = None
        return moment.astimezone(utc).date().isoformat() if moment is not None and moment.tzinfo else value[:10]

    def approximate(s):
        """Followers: rounded when the row says so, or when the saved TikTok payload holds another, exact figure."""
        return s["follower_count_exact"] == 0 or (s["payload_followers"] is not None and int(s["payload_followers"]) != s["follower_count"])

    def key_sentences(s):
        """One 'PGP key' value per key of the profile, with what the key block says about its expiry."""
        out = []
        for k in lite.execute("""SELECT k.*, f.fingerprint, f.armored_key, f.fetched_at FROM profile_pgp_key k JOIN pgp_key f USING(pgp_key_id)
                                 WHERE k.profile_id = ? ORDER BY f.fingerprint""", (s["profile_id"],)):
            fetched = instant(k["fetched_at"]).astimezone(utc)
            if k["armored_key"] is None:
                life = "no key block is stored, so its expiry is unknown"
            else:
                created, expires, _ = openpgp_dates(k["armored_key"])
                if expires is None:
                    life = "the key states no expiry date"
                elif expires < fetched:
                    life = f"the key states that it expired on {expires:%Y-%m-%d}, before we fetched it on {fetched:%Y-%m-%d}"
                else:
                    life = f"the key states that it expires on {expires:%Y-%m-%d}"
            link = " (this profile links to that page)" if k["profile_link_raw_path"] else ""
            out.append(f"{k['fingerprint']}; proof {k['proof']} at {k['proof_url']}{link}; {life}")
        return out

    undeclared = {}                                       # public figures with several accounts: the ones no declared link reaches
    for row in lite.execute("""SELECT p.*, per.slug FROM profile p JOIN person per USING(person_id)
                               WHERE per.cohort = 'public_figure' AND p.platform <> 'official_record' ORDER BY per.slug, p.platform, p.handle_normalized"""):
        several = lite.execute("SELECT count(*) FROM profile WHERE person_id = ? AND platform <> 'official_record'", (row["person_id"],)).fetchone()[0] > 1
        if several and row["platform"] != "alias" and row["profile_id"] not in reached:
            undeclared.setdefault(row["slug"], []).append(f"{row['platform']}:{shown(row)}")

    work = tempfile.mkdtemp(prefix="comp426-intelosint-work-")
    raw_dir = os.path.join(work, "raw")
    pg = Postgres(os.path.join(repo, "db", "intelosint", "deployed_schema.sql"))
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    try:
        # ---------------------------------------------------------------- det
        def deterministic():
            export(out, "qualified")
            first = tree_hash(out)
            export(out, "qualified")
            second = tree_hash(out)
            problems = [f"{k} differs between two runs" for k in sorted(set(first) | set(second)) if first.get(k) != second.get(k)]
            manifest = json.load(open(os.path.join(out, "manifest.json")))
            rows = json.load(open(os.path.join(out, "rows.json")))["files"]
            for name in FILES:
                if manifest["files"][name]["sha256"] != first.get(name):
                    problems.append(f"manifest sha256 of {name} is wrong")
                if manifest["teardown"][TEARDOWN[name]]["sha256"] != first.get(TEARDOWN[name]):
                    problems.append(f"manifest sha256 of {TEARDOWN[name]} is wrong")
                for t in TABLES:
                    if not manifest["files"][name]["rows"][t] == len(rows[name][t]) == expected[name][t]:
                        problems.append(f"{name} {t}: manifest {manifest['files'][name]['rows'][t]}, rows.json {len(rows[name][t])}, SQLite {expected[name][t]}")
            for name in FILES + tuple(TEARDOWN.values()):
                data = sql_file(out, name)
                if b"\r" in data or b"\x00" in data:
                    problems.append(f"{name} contains a carriage return or NUL byte")
                data.decode("utf-8")
            return problems, f"{len(first)} files identical on re-run; manifest sha256 and counts match; the 4 SQL files are UTF-8 without carriage return"
        if not check("det", "export is deterministic; manifest matches files", deterministic):
            raise RuntimeError("no usable export")
        manifest = json.load(open(os.path.join(out, "manifest.json")))
        export(raw_dir, "raw")
        pg.start()

        def load(db, name, directory=None, stop=True):
            return pg.psql(db, sql_file(directory or out, name), stop)

        def loaded(db, *names):
            for name in names:
                rc, err = load(db, name)
                if rc != 0 or "ERROR" in err:
                    raise RuntimeError(f"{name} did not load into {db}: {err[-300:]}")
            return db

        # ---------------------------------------------------------------- s1
        def schema_is_the_dump():
            db, problems = pg.fresh("schema_only"), []
            got = {}
            for c in pg.query(db, """SELECT table_name, column_name, data_type, is_nullable = 'YES' AS nullable, column_default FROM information_schema.columns
                                     WHERE table_schema = 'public' ORDER BY table_name, ordinal_position"""):
                got.setdefault(c["table_name"], []).append((c["column_name"], c["data_type"], c["nullable"], c["column_default"]))
            for table in sorted(set(got) | set(DUMP)):
                have, want = got.get(table, []), DUMP.get(table, [])
                if [c[0] for c in have] != [c[0] for c in want]:
                    problems.append(f"{table}: columns {[c[0] for c in have]}, the dump has {[c[0] for c in want]}")
                    continue
                problems += [f"{table}.{h[0]}: {dict(zip(('type', 'nullable', 'default'), h[1:]))}, the dump has {dict(zip(('type', 'nullable', 'default'), w[1:]))}"
                             for h, w in zip(have, want) if h != w]
            keys = {table: [(), [], {}] for table in DUMP}
            for c in pg.query(db, """SELECT c.conrelid::regclass::text AS tbl, c.contype::text AS kind, c.confrelid::regclass::text AS ref, c.confdeltype::text AS del,
                                            (SELECT array_agg(a.attname::text ORDER BY k.n) FROM unnest(c.conkey) WITH ORDINALITY k(att, n)
                                             JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.att) AS cols,
                                            (SELECT array_agg(a.attname::text ORDER BY k.n) FROM unnest(c.confkey) WITH ORDINALITY k(att, n)
                                             JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.att) AS refcols
                                     FROM pg_constraint c WHERE c.connamespace = 'public'::regnamespace AND c.conrelid <> 0"""):
                entry = keys.setdefault(c["tbl"], [(), [], {}])
                if c["kind"] == "p":
                    entry[0] = tuple(c["cols"])
                elif c["kind"] == "u" and len(c["cols"]) == 1:
                    entry[1].append(c["cols"][0])
                elif c["kind"] == "f" and len(c["cols"]) == 1 and c["del"] == "a":
                    entry[2][c["cols"][0]] = (c["ref"] if "." in c["ref"] else "public." + c["ref"]) + "." + c["refcols"][0]
                else:
                    problems.append(f"{c['tbl']}: a constraint the dump does not show (type {c['kind']} on {c['cols']}, on delete {c['del']})")
            for table, (primary, unique, references) in DUMP_KEYS.items():
                have = keys.get(table, [(), [], {}])
                if (tuple(have[0]), tuple(sorted(have[1])), have[2]) != (primary, tuple(sorted(unique)), references):
                    problems.append(f"{table}: keys {have}, the dump has {(primary, unique, references)}")
            enums = {}
            for e in pg.query(db, "SELECT t.typname::text AS name, e.enumlabel::text AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid ORDER BY t.typname, e.enumsortorder"):
                enums.setdefault(e["name"], []).append(e["label"])
            if enums != DUMP_ENUMS:
                problems.append(f"enum types {enums}, his documentation has {DUMP_ENUMS}")
            extra = pg.query(db, """SELECT (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal) AS triggers,
                                           (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public') AS indexes,
                                           (SELECT count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype IN ('p', 'u')) AS constraints""")[0]
            if extra["triggers"] or extra["indexes"] != extra["constraints"]:
                problems.append(f"the reconstruction has {extra['triggers']} triggers and {extra['indexes']} indexes for {extra['constraints']} key constraints; the dump shows none beyond the keys")
            answers = []
            for statement in CATALOG:                                             # what the README asks the teammate to run
                try:
                    answers.append(len(pg.query(db, statement.rstrip(";"))))
                except RuntimeError as error:
                    problems.append(f"catalog query fails: {statement[:50]}... {str(error)[-120:]}")
            # the README remark about uuid defaults on foreign keys: an insert that leaves such a column out cannot succeed
            pg.must(db, """INSERT INTO public.threat_actors (id, name, aliases) VALUES ('99999999-9999-4999-8999-999999999991', 's1 actor', '{}');
                           INSERT INTO public.personas (id, actor_id, platform, handle) VALUES ('99999999-9999-4999-8999-999999999992', '99999999-9999-4999-8999-999999999991', 's1', 's1');""", "preparation")
            rc, err = pg.psql(db, "INSERT INTO public.messages (persona_id, posted_at) VALUES ('99999999-9999-4999-8999-999999999992', now());")
            if rc == 0 or "messages_signing_key_id_fkey" not in err:
                problems.append(f"an INSERT into messages without signing_key_id did not fail on its foreign key: rc {rc} {err[-120:]}")
            defaults = sum(1 for table in DUMP for c in DUMP[table] if c[3] == UUID and c[0] in DUMP_KEYS[table][2])
            return problems, (f"{sum(len(c) for c in DUMP.values())} columns of {len(DUMP)} tables equal the dump in order, type, NULL and default; primary keys, "
                              f"single-column UNIQUE and foreign keys equal it and there is no other constraint, index or trigger; enum values as documented; the "
                              f"{len(CATALOG)} catalog queries of the README run ({', '.join(str(n) for n in answers)} rows here); {defaults} foreign-key columns default "
                              "to gen_random_uuid(), and an INSERT that omits messages.signing_key_id fails on messages_signing_key_id_fkey")
        check("s1", "deployed_schema.sql equals the teammate's dump; catalog queries run", schema_is_the_dump)

        # ---------------------------------------------------------------- a
        def loads(key, db, order):
            def fn():
                pg.fresh(db)
                problems = []
                for name in order:
                    rc, err = load(db, name)
                    if rc != 0 or "ERROR" in err:
                        problems.append(f"{name}: rc {rc} {err[-300:]}")
                return problems, "rows " + " ".join(f"{t}={n}" for t, n in pg.counts(db).items())
            return check(key, " then ".join(n[:2] for n in order) + (" alone" if len(order) == 1 else "") + " loads with zero errors on a fresh database", fn)
        loads("a1", "only01", FILES[:1]), loads("a2", "only02", FILES[1:]), loads("a3", "first01", FILES), loads("a4", "first02", FILES[::-1])
        DB = "first01"

        def actors_updated(actor_id):
            """threat_actors.updated_at as the files write it, read back from the database that loaded them first."""
            return pg.query(DB, f"SELECT updated_at FROM public.threat_actors WHERE id = '{actor_id}'")[0]["updated_at"]

        # ---------------------------------------------------------------- b
        def reload_is_noop():
            before, versions = pg.fingerprint(DB), pg.physical(DB)
            problems = []
            for name in FILES + FILES[::-1]:
                rc, err = load(DB, name)
                if rc != 0 or "ERROR" in err:
                    problems.append(f"reload {name}: rc {rc} {err[-300:]}")
            after = pg.fingerprint(DB)
            problems += [f"{t}: {before[t]} -> {after[t]}" for t in before if before[t] != after[t]]
            rewritten = versions - pg.physical(DB)
            if rewritten:
                problems.append(f"{len(rewritten)} rows were written again by the reload (new xmin or ctid), e.g. in {sorted(rewritten)[0][0]}")
            other = pg.fingerprint("first02")
            problems += [f"{t}: differs between load orders" for t in after if other[t] != after[t]]
            return problems, (f"count:md5 unchanged for all 6 tables after loading both files twice more, and none of the {len(versions)} rows got a new "
                              "version (same xmin and ctid); same content in both load orders")
        check("b", "second load changes no row count, no row content and writes no row", reload_is_noop)

        def reload_with_trigger():
            problems = []
            for when in ("UPDATE", "INSERT OR UPDATE"):
                db = pg.fresh("trigger_" + when.replace(" ", "_").lower(), TOUCH_TRIGGER.format(when=when))
                loaded(db, *FILES)
                first, versions = pg.fingerprint(db), pg.physical(db)
                loaded(db, *FILES[::-1])
                again = pg.fingerprint(db)
                problems += [f"trigger BEFORE {when}: {t} changed on the second load" for t in first if first[t] != again[t]]
                if versions != pg.physical(db):
                    problems.append(f"trigger BEFORE {when}: the second load wrote rows again")
                if when == "UPDATE":                                             # the trigger never fired: same content as without it
                    plain = pg.fingerprint(DB)
                    problems += [f"trigger BEFORE UPDATE: {t} differs from a database without the trigger" for t in plain if plain[t] != first[t]]
            # what a reload does overwrite: a row of ours that somebody edited. Only updated_at is not compared.
            db = pg.fresh("edited")
            loaded(db, *FILES)
            row = {t: pg.query(db, f"SELECT * FROM public.{t} ORDER BY 1, 2 LIMIT 1")[0] for t in TABLES}
            moved = pg.query(db, "SELECT id FROM public.threat_actors ORDER BY id DESC LIMIT 1")[0]["id"]
            pg.must(db, f"""UPDATE public.threat_actors SET summary = 'edited in the app', motivation = 'espionage' WHERE id = '{row["threat_actors"]["id"]}';
                            UPDATE public.personas SET notes = 'edited in the app', last_seen = '1999-01-01' WHERE id = '{row["personas"]["id"]}';
                            UPDATE public.pgp_keys SET armored_key = NULL WHERE id = '{row["pgp_keys"]["id"]}';
                            UPDATE public.persona_pgp_keys SET proof_url = 'https://example.invalid/edited' WHERE persona_id = '{row["persona_pgp_keys"]["persona_id"]}';
                            UPDATE public.persona_links SET rationale = 'edited in the app' WHERE id = '{row["persona_links"]["id"]}';
                            UPDATE public.messages SET excerpt = 'edited in the app', metadata = '{{"edited": true}}' WHERE id = '{row["messages"]["id"]}';
                            UPDATE public.threat_actors SET updated_at = '2001-01-01T00:00:00Z' WHERE id = '{moved}';""", "edits")
            edited = pg.fingerprint(db)
            if not all(edited[t] != pg.fingerprint(DB)[t] for t in edited):
                problems.append("the edits did not change every table")
            loaded(db, *FILES)
            kept = pg.query(db, f"SELECT updated_at = '2001-01-01T00:00:00Z' AS kept FROM public.threat_actors WHERE id = '{moved}'")[0]["kept"]
            if not kept:
                problems.append("a row in which only updated_at differed was written again")
            pg.must(db, f"UPDATE public.threat_actors SET updated_at = '{actors_updated(moved)}' WHERE id = '{moved}';", "restore")
            restored, plain = pg.fingerprint(db), pg.fingerprint(DB)
            problems += [f"{t}: an edited row of ours was not restored by loading again" for t in plain if plain[t] != restored[t]]
            return problems, ("with an updated_at trigger (BEFORE UPDATE, and BEFORE INSERT OR UPDATE) on threat_actors and personas, a second load changes no "
                              "content and writes no row; with BEFORE UPDATE the content equals a database without the trigger. A row of ours edited in each "
                              "of the 6 tables gets our values back on the next load; a row in which only updated_at differs is left alone")
        check("b2", "second load with an updated_at trigger; edited rows are restored", reload_with_trigger)

        # ---------------------------------------------------------------- c
        def counts():
            problems = []
            for db, want in (("only01", expected[FILES[0]]), ("only02", expected[FILES[1]]), (DB, both)):
                got = pg.counts(db)
                problems += [f"{db} {t}: Postgres {got[t]}, SQLite {want[t]}" for t in TABLES if got[t] != want[t]]
            extra = pg.query(DB, "SELECT (SELECT count(*) FROM public.profiles) + (SELECT count(*) FROM public.watchlist) + (SELECT count(*) FROM auth.users) AS n")[0]["n"]
            if extra:
                problems.append(f"{extra} rows written to profiles/watchlist/auth.users")
            return problems, " | ".join(f"{n[:2]}: " + " ".join(f"{t}={expected[n][t]}" for t in TABLES) for n in FILES)
        check("c", "row counts per table equal counts computed from SQLite", counts)

        # ---------------------------------------------------------------- d
        def integrity():
            q = {
                "personas without an actor": "SELECT count(*) AS n FROM public.personas p LEFT JOIN public.threat_actors t ON t.id = p.actor_id WHERE t.id IS NULL",
                "links with NULL source/target": "SELECT count(*) AS n FROM public.persona_links WHERE source_persona_id IS NULL OR target_persona_id IS NULL",
                "links with an orphan end": """SELECT count(*) AS n FROM public.persona_links l LEFT JOIN public.personas s ON s.id = l.source_persona_id
                                               LEFT JOIN public.personas t ON t.id = l.target_persona_id WHERE s.id IS NULL OR t.id IS NULL""",
                "self-links": "SELECT count(*) AS n FROM public.persona_links WHERE source_persona_id = target_persona_id",
                "duplicate (source,target,type)": "SELECT count(*) - count(DISTINCT (source_persona_id, target_persona_id, link_type)) AS n FROM public.persona_links",
                "duplicate handles": "SELECT count(*) - count(DISTINCT handle) AS n FROM public.personas",
                "duplicate actor names": "SELECT count(*) - count(DISTINCT name) AS n FROM public.threat_actors",
                "excerpts over 500": "SELECT count(*) AS n FROM public.messages WHERE char_length(excerpt) > 500",
                "messages without posted_at": "SELECT count(*) AS n FROM public.messages WHERE posted_at IS NULL",
                "messages without a persona": "SELECT count(*) AS n FROM public.messages m LEFT JOIN public.personas p ON p.id = m.persona_id WHERE p.id IS NULL",
                "messages with an orphan signing key": "SELECT count(*) AS n FROM public.messages m LEFT JOIN public.pgp_keys k ON k.id = m.signing_key_id WHERE m.signing_key_id IS NOT NULL AND k.id IS NULL",
                "key attachments with an orphan end": """SELECT count(*) AS n FROM public.persona_pgp_keys j LEFT JOIN public.personas p ON p.id = j.persona_id
                                                       LEFT JOIN public.pgp_keys k ON k.id = j.pgp_key_id WHERE p.id IS NULL OR k.id IS NULL""",
                "fingerprints not uppercase hex": "SELECT count(*) AS n FROM public.pgp_keys WHERE fingerprint !~ '^[0-9A-F]+$'",
                "avatar_path without avatar_sha256 or the reverse": "SELECT count(*) AS n FROM public.personas WHERE (avatar_path IS NULL) <> (avatar_sha256 IS NULL)",
            }
            problems = [f"{n} {what}" for what, sql in q.items() for n in [pg.query(DB, sql)[0]["n"]] if n]
            rows = pg.query(DB, "SELECT id, avatar_path, avatar_sha256 FROM public.personas WHERE avatar_path IS NOT NULL")
            on_disk = set(tree_hash(os.path.join(out, "avatars")).items())
            for r in rows:
                path = os.path.join(out, "avatars", r["avatar_path"])
                if not os.path.isfile(path):
                    problems.append(f"avatar file missing: {r['avatar_path']}")
                elif hashlib.sha256(open(path, "rb").read()).hexdigest() != r["avatar_sha256"]:
                    problems.append(f"avatar sha256 mismatch: {r['avatar_path']}")
                if not r["avatar_path"].startswith(f"{r['id']}/{r['avatar_sha256']}."):
                    problems.append(f"avatar_path is not persona_id/sha256.ext: {r['avatar_path']}")
            if {r["avatar_path"] for r in rows} != {k for k, _ in on_disk}:
                problems.append("avatars/ holds files that no persona points at, or the reverse")
            source = lite.execute("SELECT count(*) FROM profile WHERE avatar_path IS NOT NULL AND platform <> 'official_record'").fetchone()[0]
            if source != len(rows):
                problems.append(f"{len(rows)} personas with an avatar, {source} cached avatars in SQLite")
            return problems, f"{len(q)} integrity queries return 0; {len(rows)} avatar files present with matching sha256"
        check("d", "foreign keys, uniqueness, excerpt length, posted_at, avatar files", integrity)

        # ---------------------------------------------------------------- e
        def handles():
            problems = []
            rows = pg.query(DB, "SELECT id, platform, handle FROM public.personas")
            by_handle = {}
            for src in lite.execute("SELECT platform, handle, handle_normalized FROM profile"):
                by_handle.setdefault((src["platform"], shown(src)), []).append(src["handle_normalized"])
            for r in rows:
                slug, sep, handle = r["handle"].partition(":")
                src = by_handle.get((slug, handle), [])
                if not sep or len(src) != 1:
                    problems.append(f"{r['handle']!r} is not exactly one source profile")
                elif DISPLAY.get(slug) != r["platform"] or uid(f"persona:{slug}:{src[0]}") != r["id"]:
                    problems.append(f"{r['handle']!r} parses back to another profile than its id/platform")
            return problems, f"{len(rows)} handles parse back to their own source profile"
        check("e", "qualified handles parse back to an existing source profile", handles)

        # ---------------------------------------------------------------- f
        rnd = random.Random(a.seed)

        def pick(table, exclude=()):
            ids = [r["id"] for r in pg.query(DB, f"SELECT id FROM public.{table} ORDER BY id")]
            ids = [i for i in ids if i not in exclude]
            chosen = rnd.sample(ids, min(a.sample, len(ids)))
            return pg.query(DB, f"SELECT * FROM public.{table} WHERE id IN ({', '.join(repr(i) for i in chosen)}) ORDER BY id")

        def diff(problems, label, field, got, want):
            if got != want:
                problems.append(f"{label} {field}: Postgres {got!r:.120} != SQLite {want!r:.120}")

        def day_seen(s):
            """DATA-STANDARD 9.4: the UTC day of fetched_at for a public profile that was read from the live site."""
            if s["visibility"] != "public" or s["archived"]:
                return None
            return instant(s["fetched_at"]).astimezone(dt.timezone.utc).date().isoformat()

        def sample_personas():
            problems, rows = [], pick("personas")
            for r in rows:
                s = profiles.get(r["id"])
                if s is None:
                    problems.append(f"persona {r['id']} has no source profile"); continue
                label = f"persona {s['platform']}/{s['handle']}"
                diff(problems, label, "actor_id", r["actor_id"], uid(f"actor:{s['slug']}"))
                diff(problems, label, "platform", r["platform"], DISPLAY[s["platform"]])
                diff(problems, label, "handle", r["handle"], f"{s['platform']}:{shown(s)}")
                diff(problems, label, "profile_url", r["profile_url"], expected_url(s))
                diff(problems, label, "avatar_source_url", r["avatar_source_url"], s["avatar_url"])
                ext = os.path.splitext(s["avatar_path"])[1].lstrip(".").lower() if s["avatar_path"] else None
                diff(problems, label, "avatar_path", r["avatar_path"], f"{r['id']}/{s['avatar_sha256']}.{ext}" if s["avatar_path"] else None)
                diff(problems, label, "avatar_sha256", r["avatar_sha256"], s["avatar_sha256"] if s["avatar_path"] else None)
                diff(problems, label, "first_seen", r["first_seen"], expected_first_seen(s))
                diff(problems, label, "last_seen", r["last_seen"], day_seen(s))
                diff(problems, label, "created_at", instant(r["created_at"]), instant(s["fetched_at"]))
                diff(problems, label, "updated_at", instant(r["updated_at"]), instant(s["fetched_at"]))
            return problems, f"{len(rows)} personas: 11 columns equal (notes: all rows, checks r2 and r6)"

        def expected_rationale(link):
            c = f"{link['confidence']:.2f}"
            if link["edge_type"] in DECLARED:
                field = f", field {link['evidence_field']}" if link["evidence_field"] else ""
                return f"Declared ({link['edge_type']}{field}, confidence {c}): {link['evidence_snippet']}"
            return f"Heuristic match, not a declaration ({link['edge_type']}, confidence {c}): {link['evidence_snippet']}"

        def sample_links():
            problems, rows = [], pick("persona_links", relations)
            for r in rows:
                s, t = profiles.get(r["source_persona_id"]), profiles.get(r["target_persona_id"])
                if s is None or t is None:
                    problems.append(f"link {r['id']} has no source profiles"); continue
                label = f"link {s['platform']}/{s['handle']} -> {t['platform']}/{t['handle']} ({r['link_type']})"
                kinds = DECLARED if r["link_type"] == "profile_cross_link" else HEURISTIC if r["link_type"] == "other" else set()
                src = [l for l in lite.execute("SELECT * FROM link WHERE from_profile_id = ? AND to_profile_id = ? ORDER BY confidence DESC, link_id",
                                               (s["profile_id"], t["profile_id"])) if l["edge_type"] in kinds]
                if not src:
                    problems.append(f"{label}: no SQLite link rows"); continue
                diff(problems, label, "id", r["id"], uid(f"link:{r['source_persona_id']}:{r['target_persona_id']}:{r['link_type']}"))
                diff(problems, label, "rationale", r["rationale"], " | ".join(expected_rationale(l) for l in src))
                diff(problems, label, "evidence_url", r["evidence_url"], src[0]["evidence_url"])
                diff(problems, label, "created_at", instant(r["created_at"]), min(instant(l["created_at"]) for l in src))
            return problems, f"{len(rows)} links: id, type, rationale, evidence_url, created_at equal the merged SQLite rows"

        def check_relations():
            problems = []
            for r in relation_rows:
                label = f"relation {r['relation_id']}"
                if (r["owner"] != r["from_person_id"] or r["platform"] != "official_record"
                    or r["raw_blob_path"] != r["evidence_raw_path"] or r["canonical_url"] != r["evidence_url"]):
                    problems.append(f"{label}: incorrect record provenance")
                if (r["from_person_id"] == r["to_person_id"] or
                    any(r[k] not in ("cyber_group","cyber_reformed","cyber_attributed") for k in ("src_cohort","dst_cohort"))):
                    problems.append(f"{label}: invalid actor pair")
                raw = saved_file(repo, r["raw_blob_path"])
                passage = r["evidence_snippet"].strip("…")
                if (not passage or not raw or passage not in readable(raw) or r["matched_term"] not in passage
                        or len(r["evidence_snippet"]) > 400):
                    problems.append(f"{label}: excerpt does not quote its record")
                terms = set(json.loads(r["dst_aliases"] or "[]"))
                terms.add(re.sub(r"\s*\([^()]*\)$", "", r["dst"]))
                text = readable(raw or "")
                matches = sorted((t for t in terms if len(t) >= 5 and
                                  re.search(r"(?<![^\W_])" + re.escape(t) + r"(?![^\W_])", text)),
                                 key=lambda t: (-len(t), t))
                if not matches or matches[0] != r["matched_term"]:
                    problems.append(f"{label}: term is not the longest literal target name in the record")
            actual = pg.query(DB, """SELECT l.*,s.actor_id AS src_actor,t.actor_id AS dst_actor
                FROM public.persona_links l JOIN public.personas s ON s.id=l.source_persona_id
                JOIN public.personas t ON t.id=l.target_persona_id WHERE s.actor_id <> t.actor_id""")
            diff(problems, "relations", "ids", sorted(row["id"] for row in actual), sorted(relations))
            for row in actual:
                if row["id"] not in relations:
                    continue
                r, source, target = relations[row["id"]]
                rationale = ("Named together in an official record; this is a connection between two different actors, "
                             "not a claim that they are the same. "
                             f'The official record for {r["src"]} names {r["dst"]}: "{r["evidence_snippet"]}"')
                want = dict(source_persona_id=source, target_persona_id=target, src_actor=uid("actor:" + r["src_slug"]),
                            dst_actor=uid("actor:" + r["dst_slug"]), link_type="other", rationale=rationale,
                            evidence_url=r["evidence_url"])
                for key, value in want.items():
                    diff(problems, row["id"], key, row[key], value)
                diff(problems, row["id"], "created_at", instant(row["created_at"]), instant(r["created_at"]))
            diff(problems, "manifest", "relation count", manifest["stats"]["links"]["official_record_relations"], len(actual))
            listed = [s["source"]["relation_id"] for s in manifest["skipped"] if s["reason"] == "relation_endpoint_has_no_persona"]
            diff(problems, "manifest", "skipped relations", sorted(listed), missing_alias)
            return problems, f"{len(relation_rows)} cached mentions, {len(actual)} exported, {len(listed)} skipped"

        check("relations", "cross-actor links equal official record mentions", check_relations)

        def source_post(r):
            s = profiles.get(r["persona_id"])
            post = s and lite.execute("SELECT * FROM post WHERE profile_id = ? AND platform_post_id = ?",
                                      (s["profile_id"], r["metadata"].get("platform_post_id"))).fetchone()
            return s, post

        def expected_excerpt(text):
            return cut_excerpt(text)

        def was_cut(text):
            return text is not None and cut_excerpt(text) != lf(text)

        def sample_messages():
            problems, rows = [], pick("messages")
            for r in rows:
                s, post = source_post(r)
                if not post:
                    problems.append(f"message {r['id']} has no source post"); continue
                label = f"message {s['platform']}/{s['handle']}/{post['platform_post_id']}"
                diff(problems, label, "id", r["id"], uid(f"message:{r['persona_id']}:{post['platform_post_id']}"))
                if post["posted_at"]:
                    when, source = instant(post["posted_at"]), post["posted_at_src"] or "platform"
                else:
                    ms = (int(post["platform_post_id"]) >> 22) + 1288834974657
                    when, source = dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc) + dt.timedelta(milliseconds=ms), "snowflake"
                    if s["platform"] != "x":
                        problems.append(f"{label}: exported without a stored date")
                diff(problems, label, "posted_at", instant(r["posted_at"]), when)
                diff(problems, label, "url", r["url"], post["url"])
                text, meta = post["text"], {"platform": s["platform"], "platform_post_id": post["platform_post_id"],
                                            "source_method": post["source_method"], "fetched_at": post["fetched_at"], "posted_at_source": source}
                if post["view_count"] is not None:
                    meta["view_count"] = post["view_count"]
                if s["platform"] in ("twitch", "youtube"):
                    meta["text_kind"] = "title"
                if s["pinned_post_id"] and s["pinned_post_id"] == post["platform_post_id"]:
                    meta["is_pinned"] = True
                if was_cut(text):
                    meta.update(truncated=True, full_length=len(lf(text)))
                diff(problems, label, "excerpt", r["excerpt"], expected_excerpt(text))
                diff(problems, label, "is_pgp_signed", r["is_pgp_signed"], False)
                diff(problems, label, "signing_key_id", r["signing_key_id"], None)
                diff(problems, label, "metadata", r["metadata"], meta)
                diff(problems, label, "created_at", instant(r["created_at"]), instant(post["fetched_at"]))
            return problems, f"{len(rows)} messages: all 9 columns equal the SQLite post"

        check("f1", f"{a.sample} personas (seed {a.seed}) equal SQLite field by field", sample_personas)
        check("f2", f"{a.sample} links (seed {a.seed}) equal SQLite field by field", sample_links)
        check("f3", f"{a.sample} messages (seed {a.seed}) equal SQLite field by field", sample_messages)

        def all_keys():
            problems = []
            keys = {r["fingerprint"]: r for r in pg.query(DB, "SELECT * FROM public.pgp_keys")}
            source = lite.execute("""SELECT DISTINCT f.* FROM pgp_key f JOIN profile_pgp_key k USING(pgp_key_id)
                                     JOIN profile p USING(profile_id) WHERE p.platform <> 'official_record'""").fetchall()
            for f in source:
                r = keys.get(f["fingerprint"])
                if r is None:
                    problems.append(f"key {f['fingerprint']} is missing"); continue
                diff(problems, f["fingerprint"], "id", r["id"], uid(f"pgp:{f['fingerprint']}"))
                diff(problems, f["fingerprint"], "armored_key", r["armored_key"], f["armored_key"])
                diff(problems, f["fingerprint"], "created_at", instant(r["created_at"]), instant(f["fetched_at"]))
            joins = {(r["persona_id"], r["pgp_key_id"]): r for r in pg.query(DB, "SELECT * FROM public.persona_pgp_keys")}
            attached = lite.execute("""SELECT k.*, f.fingerprint, f.fetched_at, p.platform, p.handle_normalized FROM profile_pgp_key k
                                       JOIN pgp_key f USING(pgp_key_id) JOIN profile p USING(profile_id)
                                       WHERE p.platform <> 'official_record'""").fetchall()
            for k in attached:
                label = f"{k['platform']}/{k['handle_normalized']} key {k['fingerprint']}"
                r = joins.get((uid(f"persona:{k['platform']}:{k['handle_normalized']}"), uid(f"pgp:{k['fingerprint']}")))
                if r is None:
                    problems.append(f"{label}: attachment is missing"); continue
                diff(problems, label, "proof", r["proof"], k["proof"])
                diff(problems, label, "proof_url", r["proof_url"], k["proof_url"])
                diff(problems, label, "created_at", instant(r["created_at"]), instant(k["fetched_at"]))
            return problems, f"{len(source)} keys and {len(attached)} attachments equal SQLite (all rows)"
        check("f4", "PGP keys and attachments equal SQLite field by field", all_keys)

        # ---------------------------------------------------------------- g
        people = lite.execute("SELECT * FROM person per").fetchall()
        actors = {r["id"]: r for r in pg.query(DB, "SELECT * FROM public.threat_actors")}

        def legal_text():
            problems = []
            cyber = [p for p in people if p["cohort"] != "public_figure"]
            for p in people:
                r = actors.get(uid(f"actor:{p['slug']}"))
                if r is None:
                    problems.append(f"{p['slug']}: no threat_actors row"); continue
                diff(problems, p["slug"], "name", r["name"], p["display_name"])
                diff(problems, p["slug"], "aliases", r["aliases"], json.loads(p["aliases_json"] or "[]"))
                diff(problems, p["slug"], "motivation", r["motivation"], p["motivation"])
                diff(problems, p["slug"], "created_at", instant(r["created_at"]), instant(p["created_at"]))
                if p["cohort"] == "public_figure":
                    if not r["summary"].startswith(f"Public figure ({p['category']}). Not a threat actor") or "Legal status" in r["summary"]:
                        problems.append(f"{p['slug']}: public-figure summary is wrong")
                    continue
                for what, text in (("legal_status_summary", p["legal_status_summary"]), ("legal status word", f"Legal status: {p['legal_status']}"),
                                   ("cohort", f"Cohort: {p['cohort']}."), ("source", f"Source: {p['legal_status_source_url']}")):
                    if not text or text not in r["summary"]:
                        problems.append(f"{p['slug']}: {what} is not verbatim in the summary")
                if p["legal_status_as_of"] and f"(as of {p['legal_status_as_of']})" not in r["summary"]:
                    problems.append(f"{p['slug']}: as-of date missing")
                if not p["legal_status_as_of"] and "(as of" in r["summary"].split(p["legal_status_summary"])[0]:
                    problems.append(f"{p['slug']}: an as-of date was invented")
            if not cyber:
                problems.append("no cyber subjects in SQLite")
            return problems, f"{len(cyber)} cyber summaries contain legal_status_summary, status word and source verbatim; {len(people)} actors match person rows"
        check("g", "legal_status_summary verbatim inside every cyber summary", legal_text)

        # ---------------------------------------------------------------- h
        def raw_fails():
            pg.fresh("raw_deployed")
            errors = []
            for name in FILES:
                rc, err = load("raw_deployed", name, raw_dir)
                if rc != 0:
                    errors.append((name, err))
            if not errors:
                return ["raw handles loaded into the deployed schema; the qualification would be unnecessary"], ""
            problems = [f"{name} failed for another reason: {err[-200:]}" for name, err in errors
                        if "duplicate key value violates unique constraint \"personas_handle_key\"" not in err]
            line = next((l for l in errors[0][1].splitlines() if l.startswith("DETAIL")), "")
            return problems, f"as expected, {' and '.join(n for n, _ in errors)} stopped on personas_handle_key. {line}"
        check("h1", "raw handles FAIL on the deployed schema (unique violation on handle)", raw_fails)

        def raw_loads():
            pg.fresh("raw_relaxed", """ALTER TABLE public.personas DROP CONSTRAINT personas_handle_key;
                                       ALTER TABLE public.personas ADD CONSTRAINT personas_platform_handle_key UNIQUE (platform, handle);""")
            problems = []
            for name in FILES:
                rc, err = load("raw_relaxed", name, raw_dir)
                if rc != 0 or "ERROR" in err:
                    problems.append(f"{name}: rc {rc} {err[-300:]}")
            got = pg.counts("raw_relaxed")
            problems += [f"{t}: Postgres {got[t]}, SQLite {both[t]}" for t in TABLES if got[t] != both[t]]
            return problems, "both raw files load when the constraint is unique (platform, handle); same row counts"
        check("h2", "raw handles load with unique (platform, handle)", raw_loads)

        # ================================================================ rules of 2026-12-03
        personas = {r["id"]: r for r in pg.query(DB, "SELECT * FROM public.personas")}
        messages = pg.query(DB, "SELECT * FROM public.messages")
        stats = manifest["stats"]

        # ---------------------------------------------------------------- r1
        def last_seen():
            problems, archived, dated = [], {}, 0
            for i, s in exported_profiles.items():
                r = personas.get(i)
                if r is None:
                    problems.append(f"{s['platform']}/{s['handle']}: no persona"); continue
                diff(problems, f"persona {s['platform']}/{s['handle']}", "last_seen", r["last_seen"], day_seen(s))
                dated += r["last_seen"] is not None
                if s["visibility"] == "public" and s["archived"]:
                    archived[s["source_method"]] = archived.get(s["source_method"], 0) + 1
            leak = pg.query(DB, r"""SELECT count(*) AS n FROM public.personas
                                    WHERE last_seen IS NOT NULL AND notes ~* 'Collection: [^\n]*(wayback|web\.archive\.org)'""")[0]["n"]
            if leak:
                problems.append(f"{leak} personas whose Collection line names an archive have a last_seen date")
            if archived != stats["personas"]["last_seen_empty_archive_copy"]:
                problems.append(f"manifest says {stats['personas']['last_seen_empty_archive_copy']}, SQLite gives {archived}")
            if dated != stats["personas"]["last_seen_set"]:
                problems.append(f"manifest says {stats['personas']['last_seen_set']} dated, Postgres has {dated}")
            return problems, (f"{sum(archived.values())} personas read from an archive copy have no last_seen ("
                              + ", ".join(f"{n} {m}" for m, n in sorted(archived.items())) + f"); {dated} live public ones have the fetch day; "
                              f"{len(exported_profiles) - dated - sum(archived.values())} not collected are empty")
        check("r1", "last_seen is empty for profiles read from an archive copy", last_seen)

        # ---------------------------------------------------------------- r2 / r6: notes of every persona
        target_notes = {r["profile_id"]: r for r in lite.execute("SELECT * FROM profile_note")}

        def notes_entries(s):
            """This file's own rendering of personas.notes -> [(key or None, value)], contact details still in place."""
            out = []

            def add(key, value):
                if value is not None and str(value).strip():
                    out.append((key, lf(str(value))))
            add("Display name", s["display_name"])
            add("Bio", s["bio"])
            if s["follower_count"] is not None:
                add("Followers", f"{s['follower_count']}" + (" (approximate)" if approximate(s) else ""))
            if s["verified"] is not None:
                add("Verified", ("yes" if s["verified"] else "no") + (f" ({s['verified_type']})" if s["verified_type"] else ""))
            add("Location", s["location"])
            add("Website", s["website_url"])
            add("Account kind", s["account_kind"])
            if s["account_created_at"]:
                add("Account created", s["account_created_at"] + (f" (source: {s['account_created_src']})" if s["account_created_src"] else ""))
            add("Platform user id", s["platform_user_id"])
            add("Avatar perceptual hash", s["avatar_phash"])
            for sentence in key_sentences(s):
                add("PGP key", sentence)
            if s["platform"] == "alias":
                out.append((None, "Alias printed in an official record."))
                for e in lite.execute("""SELECT evidence_snippet, evidence_url FROM link WHERE to_profile_id = ?
                                         AND edge_type = 'official_attribution' ORDER BY link_id""", (s["profile_id"],)):
                    add("Evidence", e["evidence_snippet"])
                    add("Evidence URL", e["evidence_url"])
            elif s["visibility"] == "not_collected":
                out.append(tuple(NOT_COLLECTED.split(": ", 1)))
            else:
                add("Collection", f"{s['visibility']}; {s['source_method']}; fetched {s['fetched_at']}")
            note = target_notes.get(s["profile_id"])
            if note is not None and note["kind"] == "attribution":
                unreached = "" if s["profile_id"] in reached else "no link in this export declares this account. Our target list notes"
                add("Attribution", (unreached or "our target list notes") + f': "{note["note"]}"')
            elif note is not None:
                add("Caveat", f'our target list notes: "{note["note"]}"')
            return out

        def read_notes(notes):
            """personas.notes -> [(key or None, value)]: a line that starts with two spaces continues the value above it."""
            out = []
            for line in (notes or "").split("\n"):
                if line.startswith("  ") and out:
                    out[-1][1] += "\n" + line[2:]
                else:
                    key, colon, value = line.partition(": ")
                    out.append([key, value] if colon else [None, line])
            return [tuple(entry) for entry in out]

        def write_notes(entries):
            return "\n".join((value if key is None else f"{key}: {value}").replace("\n", "\n  ") for key, value in entries)

        scanned = {}

        def scan_notes():
            """Compare the notes of every persona with notes_entries(), line by line; done once."""
            if scanned:
                return scanned
            scan = {"notes": [], "contact": [], "lines": 0, "changed": 0, "personas": 0, "emails": 0, "phones": 0, "handles": 0, "kept": 0, "bios": 0}
            for i, s in exported_profiles.items():
                label, r = f"persona {s['platform']}/{s['handle']}", personas.get(i)
                if r is None:
                    scan["notes"].append(f"{label}: no persona"); continue
                want, got = notes_entries(s), read_notes(r["notes"])
                if s["platform"] == "alias" and "Evidence" not in [key for key, _ in want]:
                    scan["notes"].append(f"{label}: no official_attribution row to quote")
                if write_notes(got) != (r["notes"] or "") or [key for key, _ in got] != [key for key, _ in want]:
                    scan["notes"].append(f"{label}: notes do not have the expected lines: {[key for key, _ in got]} instead of {[key for key, _ in want]}"); continue
                touched = 0
                for (key, source), (_, value) in zip(want, got):
                    if key in REDACTED_LINES:
                        problems, emails, phones, handles_kept, numbers_kept = bio_changes(source, value)
                        scan["contact"] += [f"{label} {key}: {p}" for p in problems]
                        scan["lines"] += 1
                        scan["bios"] += key == "Bio"
                        touched += value != source
                        scan["emails"], scan["phones"] = scan["emails"] + emails, scan["phones"] + phones
                        scan["handles"], scan["kept"] = scan["handles"] + handles_kept, scan["kept"] + numbers_kept
                    else:
                        diff(scan["notes"], label, f"notes line {key!r}", value, source)
                        if mailboxes(value):
                            scan["contact"].append(f"{label}: an e-mail address in the line {key!r}")
                scan["changed"] += touched
                scan["personas"] += bool(touched)
            scanned.update(scan)
            return scanned

        def bios():
            scan = scan_notes()
            problems, told = list(scan["contact"]), stats["contacts"]
            marked = pg.query(DB, f"SELECT count(*) AS n FROM public.personas WHERE notes LIKE '%{CONTACT}%'")[0]["n"]
            if not marked == scan["personas"] == told["personas_changed"] == len(told["personas"]):
                problems.append(f"{marked} notes contain the placeholder, {scan['personas']} personas differ from SQLite, manifest says {told['personas_changed']}")
            if (scan["changed"], scan["emails"], scan["phones"]) != (told["lines_changed"], told["emails"], told["phone_like_runs"]):
                problems.append(f"removed here: {scan['changed']} lines, {scan['emails']} e-mail, {scan['phones']} numbers; manifest: "
                                f"{told['lines_changed']}, {told['emails']}, {told['phone_like_runs']}")
            if told["lines"] != list(REDACTED_LINES):
                problems.append(f"manifest names the lines {told['lines']}")
            elsewhere = pg.query(DB, """SELECT 'rationale of link ' || id AS what, rationale AS body FROM public.persona_links
                                        UNION ALL SELECT 'summary of ' || name, summary FROM public.threat_actors""")
            problems += [f"an e-mail address in the {r['what']}" for r in elsewhere if mailboxes(r["body"])]
            return problems, (f"{scan['lines']} lines written by the subject ({', '.join(REDACTED_LINES)}; {scan['bios']} bios): {scan['changed']} changed in "
                              f"{scan['personas']} personas ({scan['emails']} e-mail addresses and {scan['phones']} phone-like numbers replaced by {CONTACT}), the "
                              f"others identical to SQLite; nothing else differs; left in place: {scan['handles']} fediverse handle(s), {scan['kept']} number(s) "
                              f"inside a word or web address; no e-mail address in any other notes line, in {len(elsewhere)} rationales and summaries")
        check("r2", "notes: e-mail addresses and phone-like numbers removed from what the subject wrote, nothing else changed", bios)

        def excerpts():
            problems, with_mail = [], 0
            for r in messages:
                s, post = source_post(r)
                if not post:
                    problems.append(f"message {r['id']} has no source post"); continue
                diff(problems, f"message {s['platform']}/{s['handle']}/{post['platform_post_id']}", "excerpt", r["excerpt"], expected_excerpt(post["text"]))
                with_mail += bool(r["excerpt"] and MAILBOX.search(r["excerpt"]))
            marked = pg.query(DB, f"SELECT count(*) AS n FROM public.messages WHERE excerpt LIKE '%{CONTACT}%'")[0]["n"]
            if marked:
                problems.append(f"{marked} excerpts contain {CONTACT}")
            cut = sum(1 for r in messages if r["metadata"].get("truncated"))
            if cut != stats["messages"]["truncated"]:
                problems.append(f"{cut} truncated messages, manifest says {stats['messages']['truncated']}")
            over = [r for r in messages if r["excerpt"] is not None and units(r["excerpt"]) > 500]
            if over:
                problems.append(f"{len(over)} excerpts are longer than 500 UTF-16 code units")
            return problems, (f"{len(messages)} excerpts equal post.text ({cut} cut to 500 UTF-16 code units, none longer); none redacted "
                              f"({with_mail} contain an e-mail-like string, unchanged)")
        check("r2b", "message excerpts are verbatim, only truncated", excerpts)

        # ---------------------------------------------------------------- r3
        def actor_updated():
            problems, fallback = [], 0
            for p in people:
                r = actors.get(uid(f"actor:{p['slug']}"))
                if r is None:
                    problems.append(f"{p['slug']}: no threat_actors row"); continue
                diff(problems, p["slug"], "updated_at", instant(r["updated_at"]), instant(p["updated_at"] or p["created_at"]))
                fallback += p["updated_at"] is None
            empty = pg.query(DB, "SELECT (SELECT count(*) FROM public.threat_actors WHERE updated_at IS NULL) + (SELECT count(*) FROM public.personas WHERE updated_at IS NULL) AS n")[0]["n"]
            if empty:
                problems.append(f"{empty} actors or personas have updated_at NULL")
            if fallback != one("SELECT count(*) FROM person WHERE updated_at IS NULL") or fallback != stats["actors"]["updated_at_from_created_at"]:
                problems.append(f"{fallback} fall back to created_at; manifest says {stats['actors']['updated_at_from_created_at']}")
            return problems, f"{len(people)} actors: updated_at = person.updated_at, {fallback} of them = created_at because it is NULL; none NULL in Postgres"
        check("r3", "threat_actors.updated_at is never NULL (falls back to created_at)", actor_updated)

        # ---------------------------------------------------------------- r4
        def expected_summary(p):
            if p["cohort"] == "public_figure":
                lone = undeclared.get(p["slug"])
                if not lone:
                    return PUBLIC_FIGURE.format(category=p["category"]) + " All linked accounts are self-declared by the subject."
                it = "it" if len(lone) == 1 else "them"
                return (PUBLIC_FIGURE.format(category=p["category"]) + f" Linked accounts are self-declared by the subject, except {', '.join(lone)}: "
                        f"this export holds no declaration for {it}, and any link to {it} is a heuristic match.")
            as_of = f" (as of {p['legal_status_as_of']})" if p["legal_status_as_of"] else ""
            text = f"Cohort: {p['cohort']}. Legal status: {p['legal_status']}{as_of}. {p['legal_status_summary']} Source: {p['legal_status_source_url']}"
            if p["motivation"] != "unknown":
                text += MOTIVATION[p["motivation_basis"]].format(value=p["motivation"], quote=p["motivation_quote"], url=p["motivation_source_url"])
            return text

        def motivation():
            problems, by_basis = [], {}
            for p in people:
                r, slug = actors.get(uid(f"actor:{p['slug']}")), p["slug"]
                if r is None:
                    problems.append(f"{slug}: no threat_actors row"); continue
                diff(problems, slug, "motivation", r["motivation"], p["motivation"])
                if p["motivation"] == "unknown":
                    by_basis["unknown"] = by_basis.get("unknown", 0) + 1
                    if "Motivation" in r["summary"].replace(p["legal_status_summary"] or "", ""):
                        problems.append(f"{slug}: the summary states a motivation but the value is unknown")
                else:
                    basis, convicted = p["motivation_basis"], p["legal_status"] in ADJUDICATED
                    by_basis[basis] = by_basis.get(basis, 0) + 1
                    if basis not in MOTIVATION or not p["motivation_quote"] or not p["motivation_source_url"]:
                        problems.append(f"{slug}: exported with motivation {p['motivation']} but basis, quote or source is missing"); continue
                    if p["cohort"] == "public_figure" or (basis == "official_adjudicated") != convicted and basis != "self_described":
                        problems.append(f"{slug}: basis {basis} does not fit cohort {p['cohort']} / legal_status {p['legal_status']}")
                    if basis == "self_described" and p["cohort"] != "cyber_group":
                        problems.append(f"{slug}: 'the group's own description' is used for cohort {p['cohort']}")
                    if f'"{p["motivation_quote"]}"' not in r["summary"]:
                        problems.append(f"{slug}: the quote is not verbatim in the summary")
                diff(problems, slug, "summary", r["summary"], expected_summary(p))
            old = pg.query(DB, "SELECT count(*) AS n FROM public.threat_actors WHERE summary LIKE '%Motivation (%'")[0]["n"]
            if old:
                problems.append(f"{old} summaries still use the old 'Motivation (<basis>)' suffix")
            in_pg = {r["k"]: r["n"] for r in pg.query(DB, "SELECT motivation::text AS k, count(*) AS n FROM public.threat_actors GROUP BY 1")}
            in_lite = {r[0]: r[1] for r in lite.execute("SELECT motivation, count(*) FROM person GROUP BY 1")}
            if in_pg != in_lite:
                problems.append(f"motivation values: Postgres {in_pg}, SQLite {in_lite}")
            if by_basis != stats["actors"]["motivation"]:
                problems.append(f"per basis: SQLite {by_basis}, manifest {stats['actors']['motivation']}")
            if undeclared != stats["actors"]["public_figures_with_undeclared_accounts"]:
                problems.append(f"public figures with an account no declared link reaches: here {undeclared}, manifest {stats['actors']['public_figures_with_undeclared_accounts']}")
            claims = pg.query(DB, """SELECT t.name FROM public.threat_actors t WHERE t.summary LIKE '%All linked accounts are self-declared by the subject.'
                                     AND (SELECT count(*) FROM public.personas p WHERE p.actor_id = t.id) > 1
                                     AND EXISTS (SELECT 1 FROM public.personas p WHERE p.actor_id = t.id AND NOT EXISTS (
                                         SELECT 1 FROM public.persona_links l WHERE l.link_type = 'profile_cross_link' AND p.id IN (l.source_persona_id, l.target_persona_id)))""")
            problems += [f"{r['name']}: the summary says all linked accounts are self-declared, but one persona has no declared link" for r in claims]
            return problems, (f"{len(people)} summaries equal this file's rendering; motivation by basis: "
                              + ", ".join(f"{k} {v}" for k, v in sorted(by_basis.items())) + "; every quote verbatim; 'All linked accounts are self-declared' only "
                              f"where a declared link reaches every persona ({len(undeclared)} public figure(s) name the exception: "
                              + (", ".join(h for handles in undeclared.values() for h in handles) or "none") + ")")
        check("r4", "summary states the motivation in the wording of its basis, quote verbatim", motivation)

        def refuses():
            """Copies of the database with one unsupported motivation each: the exporter must stop and write nothing."""
            unsettled = one(f"SELECT slug FROM person WHERE cohort LIKE 'cyber!_%' ESCAPE '!' AND cohort <> 'cyber_group' AND legal_status NOT IN {ADJUDICATED} ORDER BY slug LIMIT 1")
            settled = one(f"SELECT slug FROM person WHERE cohort LIKE 'cyber!_%' ESCAPE '!' AND cohort <> 'cyber_group' AND legal_status IN {ADJUDICATED} ORDER BY slug LIMIT 1")
            figure = one("SELECT slug FROM person WHERE cohort = 'public_figure' ORDER BY slug LIMIT 1")
            full = "motivation = 'financial', motivation_quote = 'q', motivation_source_url = 'https://example.invalid/'"
            cases = [
                ("no basis", settled, f"{full}, motivation_basis = NULL"),
                ("no quote", settled, f"{full}, motivation_basis = 'official_adjudicated', motivation_quote = NULL"),
                ("blank quote", settled, f"{full}, motivation_basis = 'official_adjudicated', motivation_quote = '  '"),
                ("no source", settled, f"{full}, motivation_basis = 'official_adjudicated', motivation_source_url = NULL"),
                (f"official_adjudicated without a plea or conviction ({unsettled})", unsettled, f"{full}, motivation_basis = 'official_adjudicated'"),
                (f"official_statement after a plea or conviction ({settled})", settled, f"{full}, motivation_basis = 'official_statement'"),
                (f"self_described for a person ({settled})", settled, f"{full}, motivation_basis = 'self_described'"),
                (f"a motivation for a public figure ({figure})", figure, f"{full}, motivation_basis = 'official_statement'"),
            ]
            problems = []

            def attempt(label, slug, change):
                copy, target = os.path.join(work, "case.sqlite"), os.path.join(work, "case-out")
                shutil.rmtree(target, ignore_errors=True)
                if os.path.exists(copy):
                    os.remove(copy)
                with sqlite3.connect(copy) as writable:
                    lite.backup(writable)
                    if change:
                        if writable.execute(f"UPDATE person SET {change} WHERE slug = ?", (slug,)).rowcount != 1:
                            raise RuntimeError(f"case {label!r}: no person row to change")
                writable.close()
                p = exporter(target, "qualified", copy)
                return p.returncode, (p.stdout + p.stderr).decode(errors="replace"), os.path.exists(target)
            rc, text, wrote = attempt("unchanged copy", None, None)
            if rc != 0 or not wrote:
                problems.append(f"the unchanged copy of the database does not export: {text[-200:]}")
            for label, slug, change in cases:
                if slug is None:
                    problems.append(f"case {label!r}: no suitable person in SQLite"); continue
                rc, text, wrote = attempt(label, slug, change)
                if rc == 0 or wrote or "nothing written" not in text or slug not in text:
                    problems.append(f"case {label!r}: exporter returned {rc}, output directory written: {wrote}, message {text.strip()[-160:]!r}")
            return problems, f"an unchanged copy exports; {len(cases)} copies with one bad motivation each are refused and nothing is written: " + "; ".join(c[0] for c in cases)
        check("r4n", "exporter refuses a motivation the data does not support", refuses)

        def motivation_evidence():
            problems, bytewise = [], 0
            rows = lite.execute("SELECT slug, motivation_quote, motivation_raw_path FROM person WHERE motivation <> 'unknown' ORDER BY slug").fetchall()
            for p in rows:
                text = saved_file(repo, p["motivation_raw_path"])
                if text is None:
                    problems.append(f"{p['slug']}: no saved source page ({p['motivation_raw_path']!r})"); continue
                if " ".join(p["motivation_quote"].split()) not in readable(text):
                    problems.append(f"{p['slug']}: the quote is not in the text of {p['motivation_raw_path']}")
                bytewise += p["motivation_quote"] in text
            reviewed = os.path.join(repo, "data", "enrichment", "motivation.json")
            if os.path.isfile(reviewed):                                          # the reviewed file and the database say the same
                want = {e["slug"]: (e["motivation"], e.get("basis"), e.get("quote"), e.get("source_url"), e.get("raw_path"))
                        for e in json.load(open(reviewed, encoding="utf-8")) if e["motivation"] != "unknown"}
                have = {r[0]: tuple(r)[1:] for r in lite.execute("""SELECT slug, motivation, motivation_basis, motivation_quote, motivation_source_url, motivation_raw_path
                                                                  FROM person WHERE motivation <> 'unknown'""")}
                problems += [f"{slug}: data/enrichment/motivation.json and SQLite differ" for slug in sorted(set(want) | set(have)) if want.get(slug) != have.get(slug)]
            stray = one("SELECT count(*) FROM person WHERE motivation = 'unknown' AND coalesce(motivation_quote, motivation_basis, motivation_source_url, motivation_raw_path) IS NOT NULL")
            if stray:
                problems.append(f"{stray} persons with motivation 'unknown' still carry a quote, basis, source or evidence path")
            return problems, (f"{len(rows)} motivation quotes are in the text of their saved source page (data/raw/intelosint/motivation; gunzipped where gzip, tags "
                              f"stripped, character references decoded, white space collapsed); {bytewise} of them also byte for byte in the file")
        check("r4e", "every motivation quote is verbatim in its saved source page", motivation_evidence)

        # ---------------------------------------------------------------- r5
        def pinned():
            want = {uid("message:" + uid(f"persona:{r['platform']}:{r['handle_normalized']}") + ":" + r["platform_post_id"])
                    for r in lite.execute(f"""SELECT p.platform, p.handle_normalized, o.platform_post_id FROM post o JOIN profile p USING(profile_id)
                                              WHERE p.platform <> 'official_record' AND o.platform_post_id = p.pinned_post_id AND {DATED}""")}
            got = pg.query(DB, "SELECT id, metadata->'is_pinned' AS flag FROM public.messages WHERE metadata ? 'is_pinned'")
            problems = [f"message {r['id']}: is_pinned is {r['flag']!r}, not true" for r in got if r["flag"] is not True]
            have = {r["id"] for r in got}
            problems += [f"{len(want - have)} pinned posts lack is_pinned"] * bool(want - have) + [f"{len(have - want)} messages are marked pinned but are not the profile's pinned post"] * bool(have - want)
            if len(have) != stats["messages"]["is_pinned"]:
                problems.append(f"{len(have)} in Postgres, manifest says {stats['messages']['is_pinned']}")
            pins = one("SELECT count(*) FROM profile WHERE pinned_post_id IS NOT NULL")
            return problems, (f"{len(have)} messages have is_pinned = true, exactly the posts whose id is their profile's pinned_post_id; "
                              f"the key is absent on the other {len(messages) - len(have)} ({pins} profiles have a pinned post, {pins - len(want)} of those posts are not in our post table)")
        check("r5", "metadata.is_pinned marks the profile's pinned post and nothing else", pinned)

        # ---------------------------------------------------------------- r6
        def notes_wording():
            problems = list(scan_notes()["notes"])
            q = pg.query(DB, f"""SELECT count(*) FILTER (WHERE notes ILIKE '%not fetched%') AS old,
                                        count(*) FILTER (WHERE notes LIKE '%' || E'\\n' || '{NOT_COLLECTED}' OR notes = '{NOT_COLLECTED}') AS new,
                                        count(*) FILTER (WHERE platform = 'Official-record alias' AND notes LIKE '%Declared by the subject%') AS alias_declared,
                                        count(*) FILTER (WHERE platform = 'Official-record alias' AND notes LIKE '%Alias printed in an official record.%') AS alias
                                 FROM public.personas""")[0]
            want = one("SELECT count(*) FROM profile WHERE visibility = 'not_collected' AND platform NOT IN ('alias', 'official_record')")
            aliases = one("SELECT count(*) FROM profile WHERE platform = 'alias'")
            fetched = one("SELECT count(*) FROM profile WHERE visibility = 'not_collected' AND platform NOT IN ('alias', 'official_record') AND http_status IS NOT NULL")
            if q["old"]:
                problems.append(f"{q['old']} notes still say 'not fetched'")
            if not q["new"] == want == stats["personas"]["not_collected_declared"]:
                problems.append(f"{q['new']} notes end with the not-collected sentence, SQLite has {want} such rows, manifest {stats['personas']['not_collected_declared']}")
            if q["alias_declared"] or q["alias"] != aliases:
                problems.append(f"alias notes: {q['alias']} of {aliases} say 'Alias printed in an official record.', {q['alias_declared']} say 'Declared by the subject'")
            return problems, (f"{len(exported_profiles)} notes equal this file's rendering line by line; {want} rows end with '{NOT_COLLECTED}' "
                              f"({fetched} of them has a fetched page in SQLite), none says 'not fetched'; {aliases} alias rows quote their official record")
        check("r6", "notes: every line as specified; wording of rows that were not collected", notes_wording)

        def handles_urls_dates():
            problems, moved, renamed = [], [], []
            for i, s in exported_profiles.items():
                r = personas.get(i)
                if r is None:
                    problems.append(f"{s['platform']}/{s['handle']}: no persona"); continue
                label = f"persona {s['platform']}/{s['handle']}"
                diff(problems, label, "handle", r["handle"], f"{s['platform']}:{shown(s)}")
                diff(problems, label, "profile_url", r["profile_url"], expected_url(s))
                diff(problems, label, "first_seen", r["first_seen"], expected_first_seen(s))
                if s["platform"] != "alias" and r["profile_url"] != s["canonical_url"]:
                    moved.append(r["handle"])
                    if not any(r["profile_url"] == e["to_url"] for e in declared_edges if e["to_profile_id"] == s["profile_id"]):
                        problems.append(f"{label}: profile_url is neither the stored URL nor a URL a declared link gives")
                renamed += [r["handle"]] * (shown(s) != s["handle"])
            if sorted(moved) != sorted(x["handle"] for x in stats["personas"]["profile_url_from_declaration"]):
                problems.append(f"profile_url taken from the declaration: here {sorted(moved)}, manifest {stats['personas']['profile_url_from_declaration']}")
            if sorted(renamed) != sorted(x["handle"] for x in stats["personas"]["handle_prefix_removed"]):
                problems.append(f"handles without a URL part: here {sorted(renamed)}, manifest {stats['personas']['handle_prefix_removed']}")
            odd = pg.query(DB, r"SELECT handle, profile_url FROM public.personas WHERE platform = 'LinkedIn' AND (profile_url !~ '^https://www\.linkedin\.com/(in|company)/[^/]+/?$' OR handle ~ '^linkedin:(in|company)/')")
            problems += [f"LinkedIn persona {r['handle']}: profile_url {r['profile_url']} is not a profile or company page, or the handle keeps the URL part" for r in odd]
            zoned = one("SELECT count(*) FROM profile WHERE length(account_created_at) > 10 AND account_created_at NOT LIKE '%Z' AND account_created_at NOT LIKE '%+00:00'")
            return problems, (f"{len(exported_profiles)} personas: handle, profile_url and first_seen as specified; {len(moved)} profile_url taken from the "
                              f"subject's declaration because the stored URL is another page ({', '.join(sorted(moved)) or 'none'}); {len(renamed)} LinkedIn handles "
                              f"written without in/ or company/; first_seen is the UTC date ({zoned} stored creation times carry another offset)")
        check("r6b", "handle, profile_url and first_seen of every persona", handles_urls_dates)

        def attribution():
            problems, noted = [], []
            rows = pg.query(DB, """SELECT p.id, p.handle, p.notes, t.summary LIKE 'Public figure (%' AS figure,
                                          EXISTS (SELECT 1 FROM public.persona_links l WHERE l.link_type = 'profile_cross_link'
                                                  AND p.id IN (l.source_persona_id, l.target_persona_id)) AS declared
                                   FROM public.personas p JOIN public.threat_actors t ON t.id = p.actor_id WHERE p.platform <> 'Official-record alias'""")
            for r in rows:
                says = [value for key, value in read_notes(r["notes"]) if key == "Attribution"]
                if not r["figure"] and not r["declared"]:
                    noted.append(r["handle"])
                    if len(says) != 1 or not says[0].startswith("no link in this export declares this account. Our target list notes: \""):
                        problems.append(f"{r['handle']}: a cyber-cohort account without a declared link and without the Attribution line that says so")
                elif says and says[0].startswith("no link in this export"):
                    problems.append(f"{r['handle']}: the notes say no link declares the account, but one does")
            aliases = pg.query(DB, """SELECT count(*) AS n FROM public.personas p WHERE p.platform = 'Official-record alias' AND p.notes NOT LIKE '%' || E'\n' || 'Evidence: %'""")[0]["n"]
            if aliases:
                problems.append(f"{aliases} alias personas without an Evidence line")
            listed = {}
            for item in stats["personas"]["target_list_notes"]:
                listed.setdefault(item["kind"], []).append(item["handle"])
            in_lite = {}
            for i, s in exported_profiles.items():
                if s["profile_id"] in target_notes:
                    in_lite.setdefault(target_notes[s["profile_id"]]["kind"], []).append(f"{s['platform']}:{shown(s)}")
            if {k: sorted(v) for k, v in listed.items()} != {k: sorted(v) for k, v in in_lite.items()}:
                problems.append(f"target-list notes: manifest {listed}, SQLite {in_lite}")
            reviewed = os.path.join(repo, "data", "enrichment", "notes.json")
            if os.path.isfile(reviewed):                                          # the reviewed file and the database say the same
                want = {(e["platform"], e["handle_normalized"]): (e["kind"], e["note"]) for e in json.load(open(reviewed, encoding="utf-8")) if e["note"] is not None}
                have = {(s["platform"], s["handle_normalized"]): (target_notes[s["profile_id"]]["kind"], target_notes[s["profile_id"]]["note"])
                        for s in profiles.values() if s["profile_id"] in target_notes}
                if want != have:
                    problems.append(f"data/enrichment/notes.json has {sorted(want)}, SQLite has {sorted(have)}")
            import yaml
            targets = {p["slug"]: p for p in yaml.safe_load(open(os.path.join(repo, "targets.yaml"), encoding="utf-8"))["people"]}
            for i, s in exported_profiles.items():
                note = target_notes.get(s["profile_id"])
                if note is not None and not any(note["note"] in str(entry.get("note") or "") for entry in targets.get(s["slug"], {}).get("profiles", [])):
                    problems.append(f"{s['platform']}/{s['handle']}: the note is not in a note of {s['slug']} in targets.yaml")
            # the exporter must refuse such an account when the note is gone
            copy, target = os.path.join(work, "attribution.sqlite"), os.path.join(work, "attribution-out")
            with sqlite3.connect(copy) as writable:
                lite.backup(writable)
                gone = writable.execute("DELETE FROM profile_note WHERE kind = 'attribution'").rowcount
            writable.close()
            p = exporter(target, "qualified", copy)
            text = (p.stdout + p.stderr).decode(errors="replace")
            if noted and (not gone or p.returncode == 0 or os.path.exists(target) or "nothing written" not in text or "no attribution note" not in text):
                problems.append(f"without the attribution notes the exporter returned {p.returncode} and wrote {os.path.exists(target)}: {text.strip()[-160:]!r}")
            return problems, (f"{len(rows)} accounts: every cyber-cohort account is touched by a profile_cross_link or its notes say 'no link in this export declares "
                              f"this account' and quote our target list ({', '.join(sorted(noted)) or 'none'}); every alias persona quotes its official record; "
                              f"{sum(len(v) for v in in_lite.values())} target-list notes are literally in targets.yaml; a copy of the database without the "
                              "attribution notes is refused and nothing is written")
        check("r6c", "every cyber-cohort account is backed by a declared link or says why it is listed", attribution)

        def crafted():
            """A copy of the database in which some profiles and posts carry texts that the rules must handle. Expected values are written here."""
            long_a, long_b = "a" * 497 + "\U0001F600" * 10, "b" * 499 + "\U0001F600"
            cases = [  # (profile column, stored text, notes key, exported value)
                ("bio", "Shop: https://example.com/shop-24 8-800-555-35-35", "Bio", f"Shop: https://example.com/shop-24 {CONTACT}"),
                ("bio", "youtube.com/watch?v=abc&t=120 89161234567", "Bio", f"youtube.com/watch?v=abc&t=120 {CONTACT}"),
                ("bio", "site.ru/2024 8 (916) 123-45-67", "Bio", f"site.ru/2024 {CONTACT}"),
                ("bio", "https://api.whatsapp.com/send?phone=%2B79161234567", "Bio", f"https://api.whatsapp.com/send?phone=%2B{CONTACT}"),
                ("bio", "https://wa.me/%2B79161234567", "Bio", f"https://wa.me/%2B{CONTACT}"),
                ("bio", "viber://chat?number=%2b79161234567", "Bio", f"viber://chat?number=%2b{CONTACT}"),
                ("bio", "۰۹۱۲۳۴۵۶۷۸۹", "Bio", CONTACT),
                ("bio", "tel ٠١٢٣٤٥٦٧٨٩", "Bio", f"tel {CONTACT}"),
                ("bio", "＋７９１６１２３４５６７", "Bio", CONTACT),
                ("bio", "write to partners(at)example(dot)com or name [at] example.org", "Bio", f"write to {CONTACT} or {CONTACT}"),
                ("bio", "@user@mastodon.social https://vk.com/id1234567890 t.me/+79161234567", "Bio", f"@user@mastodon.social https://vk.com/id1234567890 t.me/{CONTACT}"),
                ("location", "someone@example.com", "Location", CONTACT),
                ("display_name", "Call 8 800 555 35 35", "Display name", f"Call {CONTACT}"),
                ("website_url", "https://wa.me/79161234567", "Website", f"https://wa.me/{CONTACT}"),
                ("bio", "line one\nCollection: public; fake\nVerified: yes (government)\r\nPGP key: none\rlast line\n", "Bio",
                 "line one\nCollection: public; fake\nVerified: yes (government)\nPGP key: none\nlast line\n"),
            ]
            copy, target = os.path.join(work, "crafted.sqlite"), os.path.join(work, "crafted-out")
            with sqlite3.connect(copy) as writable:
                lite.backup(writable)
                chosen = writable.execute("""SELECT p.profile_id, p.platform, p.handle_normalized FROM profile p JOIN person per USING(person_id)
                                             WHERE per.cohort = 'public_figure' AND p.visibility = 'public' AND p.verified IS NOT NULL
                                             ORDER BY p.profile_id LIMIT ?""", (len(cases) + 1,)).fetchall()
                if len(chosen) <= len(cases):
                    return [f"only {len(chosen)} profiles to put {len(cases) + 1} cases on"], ""
                for (profile_id, _, _), (column, text, _, _) in zip(chosen, cases):
                    writable.execute(f"UPDATE profile SET {column} = ? WHERE profile_id = ?", (text, profile_id))
                zoned = chosen[len(cases)]
                writable.execute("UPDATE profile SET account_created_at = '2020-01-01T00:30:00+03:00' WHERE profile_id = ?", (zoned[0],))
                posts = writable.execute("""SELECT o.post_id, o.platform_post_id, p.platform, p.handle_normalized FROM post o JOIN profile p USING(profile_id)
                                            JOIN person per USING(person_id) WHERE per.cohort = 'public_figure' AND o.posted_at IS NOT NULL
                                            AND p.platform = 'telegram' ORDER BY o.post_id LIMIT 3""").fetchall()
                texts = [long_a, long_b, "kept\r\nwhole \U0001F600"]
                for post, text in zip(posts, texts):
                    writable.execute("UPDATE post SET text = ? WHERE post_id = ?", (text, post[0]))
            writable.close()
            p = exporter(target, "qualified", copy)
            if p.returncode != 0:
                return ["the copy with the crafted texts does not export: " + (p.stdout + p.stderr).decode(errors="replace").strip()[-200:]], ""
            rows = json.load(open(os.path.join(target, "rows.json"), encoding="utf-8"))["files"][FILES[1]]
            by_id, problems = {r["id"]: r for r in rows["personas"]}, []
            for (profile_id, platform, handle), (column, text, key, want) in zip(chosen, cases):
                r = by_id[uid(f"persona:{platform}:{handle}")]
                got = [value for k, value in read_notes(r["notes"]) if k == key]
                if got != [want]:
                    problems.append(f"profile.{column} = {text!r:.50}: the {key} line is {got!r:.90}, expected {want!r:.70}")
                keys = [k for k, _ in read_notes(r["notes"])]
                if keys.count("Collection") != 1 or keys.count("Verified") != 1 or "PGP key" in keys:
                    problems.append(f"profile.{column} = {text!r:.50}: the notes have the keys {keys}; a line of the text passes for a line of ours")
            if by_id[uid(f"persona:{zoned[1]}:{zoned[2]}")]["first_seen"] != "2019-12-31":
                problems.append("account_created_at 2020-01-01T00:30:00+03:00 did not give first_seen 2019-12-31")
            wanted = [("a" * 497 + "\U0001F600" + "…", True, 507), ("b" * 499 + "…", True, 500), ("kept\nwhole \U0001F600", False, None)]
            messages_by_id = {r["id"]: r for r in rows["messages"]}
            for post, (want, cut, full) in zip(posts, wanted):
                r = messages_by_id[uid("message:" + uid(f"persona:{post[2]}:{post[3]}") + ":" + post[1])]
                if r["excerpt"] != want or bool(r["metadata"].get("truncated")) != cut or r["metadata"].get("full_length") != full or units(r["excerpt"]) > 500:
                    problems.append(f"post text of {len(want)} characters: excerpt {r['excerpt']!r:.40}… ({units(r['excerpt'])} UTF-16 units), metadata {r['metadata']}")
            if len(posts) < len(wanted):
                problems.append("no three dated Telegram posts of a public figure to put the long texts on")
            for name in FILES:
                if b"\r" in sql_file(target, name):
                    problems.append(f"{name} of the crafted copy contains a carriage return")
            return problems, (f"{len(cases)} crafted profile texts export as written here: a number after a web address that ends in a digit, phone links with %2B, "
                              "Arabic-Indic, Persian and full-width digits, e-mail spelled with (at)/(dot), e-mail in Location, a number in Display name and Website "
                              "are removed; a fediverse handle and a vk.com id stay; a bio that imitates Collection:, Verified: and PGP key: lines stays one Bio "
                              "value (continuation lines indented), CRLF and CR become LF and no SQL file has a carriage return; a creation time at +03:00 gives "
                              "the UTC date; post texts over 500 UTF-16 code units are cut at 500 without splitting an emoji, a shorter one is kept")
        check("r2n", "crafted texts: redaction, line endings, forged lines, emoji at the cut, time zone", crafted)

        # ---------------------------------------------------------------- r7 / r8: pre-existing rows and teardown
        ours = {"threat_actors": {name: [uid(f"actor:{r[0]}") for r in lite.execute(f"SELECT slug FROM person per WHERE {GROUP[name]}")] for name in FILES},
                "personas": {name: [uid(f"persona:{r[0]}:{r[1]}") for r in lite.execute(f"""SELECT p.platform, p.handle_normalized FROM profile p
                             JOIN person per USING(person_id) WHERE p.platform <> 'official_record' AND {GROUP[name]}""")] for name in FILES},
                "pgp_keys": {name: [uid(f"pgp:{r[0]}") for r in lite.execute(f"""SELECT DISTINCT f.fingerprint FROM pgp_key f JOIN profile_pgp_key k USING(pgp_key_id)
                             JOIN profile p USING(profile_id) JOIN person per USING(person_id) WHERE p.platform <> 'official_record' AND {GROUP[name]}
                             ORDER BY f.fingerprint""")] for name in FILES}}

        def present(db, table, name):
            ids = ours[table][name]
            return pg.query(db, f"SELECT count(*) AS n FROM public.{table} WHERE id = ANY (ARRAY[{', '.join(repr(i) for i in ids)}]::uuid[])")[0]["n"] if ids else 0

        def teardown(db, name, stop=True):
            return pg.psql(db, sql_file(out, TEARDOWN[name]), stop)

        def torn(problems, db, name):
            rc, err = teardown(db, name)
            if rc != 0 or "ERROR" in err:
                problems.append(f"{TEARDOWN[name]} on {db}: rc {rc} {err[-300:]}")

        pg.fresh("seeded", SEED)
        seeded_state = pg.state("seeded")

        def untouched():
            db = pg.clone("seeded", "ontop")
            before = pg.physical(db)
            loaded(db, *FILES)
            after, got = pg.physical(db), pg.counts(db)
            problems = [f"{t}: {got[t]} rows, expected {SEED_ROWS[t]} hand-entered + {both[t]} of ours" for t in TABLES if got[t] != SEED_ROWS[t] + both[t]]
            changed = before - after
            problems += [f"hand-entered row changed or rewritten in {tbl}: {content:.80}" for tbl, _, _, content in sorted(changed)]
            loaded(db, *FILES)                                                   # a second load must leave them alone as well
            problems += [f"hand-entered row rewritten by the second load in {tbl}" for tbl, _, _, _ in sorted(before - pg.physical(db))]
            return problems, (f"{len(before)} hand-entered rows in 9 tables (an actor, 2 personas, a link, a message, a key and its attachment, a user, "
                              "a watchlist entry) have the same xmin, ctid and content after loading both files, twice")
        check("r8b", "loading on top of unrelated rows does not modify them", untouched)

        def collisions():
            problems, done = [], []
            for name in FILES:
                group = GROUP[name]
                clash = {
                    "threat_actors_name_key": (one(f"SELECT per.display_name FROM person per WHERE {group} ORDER BY per.slug DESC LIMIT 1"),
                                               "INSERT INTO public.threat_actors (id, name, aliases) VALUES ('77777777-7777-4777-8777-777777777777', {v}, '{{}}');"),
                    "personas_handle_key": (one(f"""SELECT p.platform || ':' || p.handle FROM profile p JOIN person per USING(person_id)
                                                    WHERE p.platform <> 'official_record' AND {group} ORDER BY per.slug DESC, p.platform DESC, p.handle_normalized DESC LIMIT 1"""),
                                            "INSERT INTO public.personas (id, platform, handle) VALUES ('77777777-7777-4777-8777-777777777778', 'typed by hand', {v});"),
                    "pgp_keys_fingerprint_key": ((lite.execute(f"""SELECT f.fingerprint FROM pgp_key f JOIN profile_pgp_key k USING(pgp_key_id) JOIN profile p USING(profile_id)
                                                                   JOIN person per USING(person_id) WHERE p.platform <> 'official_record' AND {group}
                                                                   ORDER BY f.fingerprint DESC LIMIT 1""").fetchone() or [None])[0],
                                                 "INSERT INTO public.pgp_keys (id, fingerprint) VALUES ('77777777-7777-4777-8777-777777777779', {v});"),
                }
                for constraint, (value, insert) in clash.items():
                    if value is None:
                        continue                                                 # this file has no PGP key
                    db = pg.clone("seeded", f"clash_{name[:2]}_{constraint.split('_')[1]}", insert.format(v="'" + value.replace("'", "''") + "'"))
                    before = pg.dump(db)
                    for stop in (True, False):
                        rc, err = load(db, name, stop=stop)
                        label = f"{name[:2]} against {constraint} ({'with' if stop else 'without'} ON_ERROR_STOP)"
                        if f'duplicate key value violates unique constraint "{constraint}"' not in err or (stop and rc == 0):
                            problems.append(f"{label}: the load did not stop on the constraint: rc {rc} {err[:200]}")
                        if pg.dump(db) != before:
                            problems.append(f"{label}: the database changed although the load failed")
                    for other in FILES:                                          # nothing of ours may be left behind
                        if present(db, "threat_actors", other) or present(db, "personas", other):
                            problems.append(f"{name[:2]} against {constraint}: rows of {other} exist after the failed load")
                    done.append(f"{name[:2]}/{constraint}")
            if len(done) < 5:
                problems.append(f"only {len(done)} collision cases could be built: {done}")
            return problems, (f"{len(done)} cases ({', '.join(done)}), each with and without ON_ERROR_STOP: the file fails on the named constraint "
                              "and pg_dump of the database is byte-identical before and after")
        check("r8a", "a colliding pre-existing row fails the whole file and changes nothing", collisions)

        def teardown_plain():
            problems = []
            for order in (FILES, FILES[::-1]):
                db = pg.clone("seeded", "undo_" + "_".join(n[:2] for n in order))
                before = pg.dump(db)
                loaded(db, *FILES)
                for table in ours:
                    for name in FILES:
                        if present(db, table, name) != len(ours[table][name]):
                            problems.append(f"{db}: not all {table} of {name} are present after the load")
                for name in order:
                    torn(problems, db, name)
                if pg.dump(db) != before:
                    problems.append(f"{db}: pg_dump after load + teardown differs from pg_dump before the load")
                problems += [f"{db}: {present(db, table, name)} {table} of {name} left" for table in ours for name in FILES if present(db, table, name)]
                for name in order:                                               # again, and on a database that never saw the load
                    torn(problems, db, name)
                if pg.dump(db) != before:
                    problems.append(f"{db}: a second teardown changed the database")
            db = pg.clone("seeded", "undo_never_loaded")
            before = pg.dump(db)
            for name in FILES:
                torn(problems, db, name)
            if pg.dump(db) != before:
                problems.append("teardown changed a database that never had our rows")
            return problems, ("hand-entered rows + both files + both teardown files, in both orders: pg_dump is byte-identical to the dump before "
                              "the load, none of our ids is left; a second teardown and a teardown without a load change nothing")
        check("r7a", "teardown removes exactly our rows; unrelated rows untouched", teardown_plain)

        pg.clone("seeded", "seeded01")
        loaded("seeded01", FILES[0])
        pg.clone("seeded", "seeded02")
        loaded("seeded02", FILES[1])
        reference = {FILES[0]: pg.state("seeded01"), FILES[1]: pg.state("seeded02")}

        def teardown_one_file():
            problems = []
            for name, other in (FILES, FILES[::-1]):
                db = pg.clone("seeded", "undo_only_" + name[:2])
                loaded(db, *FILES)
                torn(problems, db, name)
                state = pg.state(db)
                problems += [f"after {TEARDOWN[name]} alone, {t} differs from a database that only loaded {other}" for t in state if state[t] != reference[other][t]]
                torn(problems, db, other)
                state = pg.state(db)
                problems += [f"after both teardowns, {t} differs from the hand-entered rows" for t in state if state[t] != seeded_state[t]]
            return problems, "after tearing down one file the 9 tables equal (count and md5) a database that loaded only the other file; then the other teardown leaves the hand-entered rows"
        check("r7b", "each teardown file removes its own load file only", teardown_one_file)

        def teardown_shared_key():
            keys = lite.execute(f"""SELECT DISTINCT f.fingerprint FROM pgp_key f JOIN profile_pgp_key k USING(pgp_key_id) JOIN profile p USING(profile_id)
                                    JOIN person per USING(person_id) WHERE p.platform <> 'official_record' AND {GROUP[FILES[0]]} ORDER BY 1""").fetchall()
            if len(keys) < 3:
                return [f"{FILES[0]} has {len(keys)} PGP keys; this case needs 3"], ""
            by_attachment, by_signature, unused = (k[0] for k in keys[:3])
            db = pg.clone("seeded01", "undo_shared_key", f"""
                INSERT INTO public.persona_pgp_keys (persona_id, pgp_key_id, proof, proof_url, created_at)
                  VALUES ('{HAND["persona_b"]}', '{uid("pgp:" + by_attachment)}', 'keyserver_only', NULL, '2026-11-05T00:00:00Z');
                INSERT INTO public.messages (id, persona_id, posted_at, is_pgp_signed, signing_key_id, created_at)
                  VALUES ('66666666-6666-4666-8666-666666666667', '{HAND["persona_a"]}', '2026-11-04T00:00:00Z', true, '{uid("pgp:" + by_signature)}', '2026-11-05T00:00:01Z');""")
            hand = {row for row in pg.physical(db) if row[0] in ("public.persona_pgp_keys", "public.messages")
                    and ("66666666-6666-4666-8666-666666666667" in row[3] or HAND["persona_b"] in row[3])}
            problems = []
            torn(problems, db, FILES[0])
            left = sorted(r["fingerprint"] for r in pg.query(db, "SELECT fingerprint FROM public.pgp_keys"))
            if left != sorted([HAND["fingerprint"], by_attachment, by_signature]):
                problems.append(f"keys left: {left}")
            if present(db, "threat_actors", FILES[0]) or present(db, "personas", FILES[0]):
                problems.append("actors or personas of ours are left")
            if len(hand) != 2 or not hand <= pg.physical(db):
                problems.append("the hand-entered attachment or message that uses our key was changed")
            got = pg.counts(db)
            want = dict(SEED_ROWS, pgp_keys=3, persona_pgp_keys=2, messages=2)
            problems += [f"{t}: {got[t]} rows left, expected {want[t]}" for t in TABLES if got[t] != want[t]]
            return problems, (f"a hand-entered persona attached to one of our keys and a hand-entered message signed with another: the teardown keeps "
                              f"those 2 keys, deletes the third ({unused[-16:]}) and every other row of ours, and leaves the hand-entered rows as they were")
        check("r7c", "teardown keeps a PGP key that another persona or message still uses", teardown_shared_key)

        def teardown_guard():
            documented = open(os.path.join(repo, "db", "intelosint", "documented_on_delete.sql")).read()
            pg.clone("seeded01", "seeded01_documented", documented)
            persona, actor = ours["personas"][FILES[0]][0], ours["threat_actors"][FILES[0]][0]
            key = ours["pgp_keys"][FILES[0]][0] if ours["pgp_keys"][FILES[0]] else HAND["key"]
            foreign = {
                # every uuid column is named: on the deployed tables an omitted signing_key_id defaults to a random id (check s1)
                "messages": f"""INSERT INTO public.messages (id, persona_id, posted_at, signing_key_id)
                                VALUES ('88888888-8888-4888-8888-888888888881', '{persona}', '2026-11-06T00:00:00Z', NULL);""",
                "persona_links": f"""INSERT INTO public.persona_links (id, source_persona_id, target_persona_id, link_type, rationale)
                                     VALUES ('88888888-8888-4888-8888-888888888882', '{HAND["persona_b"]}', '{persona}', 'other', 'typed by hand');""",
                "persona_pgp_keys": f"""INSERT INTO public.persona_pgp_keys (persona_id, pgp_key_id, proof) VALUES ('{persona}', '{HAND["key"]}', 'keyserver_only');""",
                "personas": f"""INSERT INTO public.personas (id, actor_id, platform, handle) VALUES ('88888888-8888-4888-8888-888888888883', '{actor}', 'XSS forum', 'hand_entered_three');""",
                "watchlist": f"""INSERT INTO auth.users (id) VALUES ('88888888-8888-4888-8888-888888888884');
                                 INSERT INTO public.profiles (id, username) VALUES ('88888888-8888-4888-8888-888888888884', 'second_user');
                                 INSERT INTO public.watchlist (user_id, actor_id) VALUES ('88888888-8888-4888-8888-888888888884', '{actor}');""",
            }
            problems = []
            for template, variant in (("seeded01", "dump"), ("seeded01_documented", "docs")):
                for table, insert in foreign.items():
                    db = pg.clone(template, f"guard_{variant}_{table}", insert)
                    before = pg.dump(db)
                    for stop in (True, False):
                        rc, err = teardown(db, FILES[0], stop)
                        if "comp426 teardown stopped and nothing was deleted: 1 row(s) in public." + table not in err or (stop and rc == 0):
                            problems.append(f"foreign row in {table}, foreign keys as in the {variant}: the teardown did not stop on it: rc {rc} {err[-200:]}")
                        if pg.dump(db) != before:
                            problems.append(f"foreign row in {table}, foreign keys as in the {variant}: the database changed although the teardown stopped")
                db = pg.clone(template, f"guard_{variant}_plain")
                torn(problems, db, FILES[0])
                state = pg.state(db)
                problems += [f"foreign keys as in the {variant}: after the teardown {t} differs from the hand-entered rows" for t in state if state[t] != seeded_state[t]]
            keys = pg.query("seeded01_documented", "SELECT count(*) AS every, count(*) FILTER (WHERE confdeltype IN ('c', 'n')) AS n FROM pg_constraint WHERE contype = 'f'")[0]
            plain = pg.query("seeded01", "SELECT count(*) FILTER (WHERE confdeltype <> 'a') AS n FROM pg_constraint WHERE contype = 'f'")[0]["n"]
            cascade = keys["n"]
            if cascade != keys["every"] or plain:
                problems.append(f"documented_on_delete.sql set {cascade} of {keys['every']} foreign keys to CASCADE/SET NULL; the reconstruction of the dump has {plain} with an action")
            return problems, (f"a foreign row in {', '.join(foreign)} that points at one of ours: the teardown raises 'comp426 teardown stopped', pg_dump is "
                              "byte-identical before and after (with and without ON_ERROR_STOP), both with the foreign keys of the dump (no action) and with the "
                              f"ON DELETE actions of his documentation ({cascade} keys CASCADE / SET NULL); without such a row the teardown leaves the hand-entered rows in both")
        check("r7d", "teardown stops instead of deleting, or cascading to, rows that are not ours", teardown_guard)

        def teardown_while_writing():
            """Another session has inserted a row that points at one of ours and has not committed yet when the teardown starts."""
            persona, actor = ours["personas"][FILES[0]][0], ours["threat_actors"][FILES[0]][0]
            cases = {
                # created_at is given, so that the database can be compared with one where the same row was simply committed
                "messages": ("", f"""INSERT INTO public.messages (id, persona_id, posted_at, signing_key_id, created_at)
                                     VALUES ('88888888-8888-4888-8888-888888888891', '{persona}', '2026-11-07T00:00:00Z', NULL, '2026-11-07T00:00:01Z');"""),
                "personas": ("", f"""INSERT INTO public.personas (id, actor_id, platform, handle, created_at)
                                     VALUES ('88888888-8888-4888-8888-888888888893', '{actor}', 'XSS forum', 'written_meanwhile', '2026-11-07T00:00:02Z');"""),
                "watchlist": ("""INSERT INTO auth.users (id) VALUES ('88888888-8888-4888-8888-888888888894');
                                 INSERT INTO public.profiles (id, username, created_at) VALUES ('88888888-8888-4888-8888-888888888894', 'second_user', '2026-11-07T00:00:03Z');""",
                              f"""INSERT INTO public.watchlist (user_id, actor_id, created_at)
                                  VALUES ('88888888-8888-4888-8888-888888888894', '{actor}', '2026-11-07T00:00:04Z');"""),
            }
            problems, waited = [], 0

            def until(condition, what):
                deadline = time.time() + 30
                while time.time() < deadline:
                    if condition():
                        return True
                    time.sleep(0.1)
                problems.append(what)
                return False

            for template, variant in (("seeded01", "dump"), ("seeded01_documented", "docs")):
                for table, (prepare, insert) in cases.items():
                    label = f"row written to {table} meanwhile, foreign keys as in the {variant}"
                    committed = pg.state(pg.clone(template, f"race_{variant}_{table}_reference", prepare + insert))   # what must be left
                    db = pg.clone(template, f"race_{variant}_{table}", prepare or None)
                    gate = pg.spawn(db)                                           # holds an advisory lock until its stdin is closed
                    sessions = [gate]
                    try:
                        gate.stdin.write(b"SELECT pg_advisory_lock(426);\n")
                        gate.stdin.flush()
                        if not until(lambda: pg.query(db, "SELECT count(*) AS n FROM pg_locks WHERE locktype = 'advisory' AND granted")[0]["n"] == 1,
                                     f"{label}: the gate session did not start"):
                            continue
                        # the writer inserts, then waits at the gate with its transaction open
                        writer = pg.spawn(db, f"BEGIN; {insert} SELECT pg_advisory_lock(426); COMMIT;")
                        sessions.append(writer)
                        if not until(lambda: pg.waiting(db, "advisory") == 1, f"{label}: the writing session did not reach its open transaction"):
                            continue
                        tearing = pg.spawn(db, sql_file(out, TEARDOWN[FILES[0]]))
                        sessions.append(tearing)
                        # it must wait for the writer (a table lock), not run past the uncommitted row
                        held = until(lambda: pg.waiting(db, "relation") >= 1 or tearing.poll() is not None, f"{label}: the teardown neither waited nor ended")
                        if held and tearing.poll() is None:
                            waited += 1
                        else:
                            problems.append(f"{label}: the teardown did not wait for the open transaction")
                        gate.stdin.close()                                        # the gate session ends, the writer commits
                        gate.stdin = None
                        writer.wait(timeout=60)
                        err = tearing.communicate(timeout=120)[1].decode(errors="replace")
                        if tearing.returncode == 0 or "comp426 teardown stopped and nothing was deleted: 1 row(s) in public." + table not in err:
                            problems.append(f"{label}: the teardown did not stop on it: rc {tearing.returncode} {err[-200:]}")
                        if writer.returncode != 0:
                            problems.append(f"{label}: the writing session failed: {writer.stderr.read().decode(errors='replace')[-200:]}")
                        state = pg.state(db)
                        problems += [f"{label}: {t} is not what it was plus the row written meanwhile" for t in state if state[t] != committed[t]]
                    finally:
                        for session in sessions:
                            if session.poll() is None:
                                session.kill()
                            for pipe in (session.stdin, session.stdout, session.stderr):
                                if pipe and not pipe.closed:
                                    pipe.close()
            return problems, (f"{len(cases) * 2} runs ({', '.join(cases)}; foreign keys as in the dump and with the ON DELETE actions of his documentation): another "
                              f"session inserts a row that points at one of ours and keeps its transaction open; the teardown waits for it on its table lock "
                              f"({waited} of {len(cases) * 2} seen waiting), then raises 'comp426 teardown stopped'; afterwards all 9 tables equal a database "
                              "where that row was committed and no teardown ran")
        check("r7f", "teardown waits for a concurrent writer and then stops instead of deleting its row", teardown_while_writing)

        def link_rules():
            problems = []
            q = pg.query(DB, """SELECT count(*) AS rows, count(DISTINCT (source_persona_id, target_persona_id, link_type)) AS typed,
                                       count(DISTINCT (source_persona_id, target_persona_id)) AS directed,
                                       count(DISTINCT (LEAST(source_persona_id, target_persona_id), GREATEST(source_persona_id, target_persona_id))) AS pairs,
                                       count(*) FILTER (WHERE source_persona_id = target_persona_id) AS self,
                                       count(*) FILTER (WHERE source_persona_id IS NULL OR target_persona_id IS NULL) AS empty FROM public.persona_links""")[0]
            told = stats["links"]
            if (q["rows"], q["typed"], q["directed"], q["pairs"], q["self"]) != (told["rows"], told["distinct_source_target_type"], told["distinct_source_target"],
                                                                                   told["distinct_pairs_ignoring_direction"], told["self_links"]):
                problems.append(f"link counts in Postgres {q}, manifest {told}")
            if q["rows"] != q["typed"] or q["self"] or q["empty"]:
                problems.append(f"links are not unique per (source, target, link_type), or one is a self-link or has an empty end: {q}")
            db = pg.fresh("links_as_documented", """ALTER TABLE public.persona_links ALTER COLUMN source_persona_id SET NOT NULL, ALTER COLUMN target_persona_id SET NOT NULL,
                                                      ADD CONSTRAINT one_per_direction_and_type UNIQUE (source_persona_id, target_persona_id, link_type),
                                                      ADD CONSTRAINT no_self_link CHECK (source_persona_id <> target_persona_id);""")
            for name in FILES:
                rc, err = load(db, name)
                if rc != 0 or "ERROR" in err:
                    problems.append(f"{name} does not load with unique (source, target, link_type), NOT NULL ends and no self-links: {err[-200:]}")
            stopped = []
            for label, rule in (("one row per (source, target)", "ALTER TABLE public.persona_links ADD CONSTRAINT stricter UNIQUE (source_persona_id, target_persona_id);"),
                                ("one row per pair and type whatever the direction", """CREATE UNIQUE INDEX stricter ON public.persona_links
                                    (LEAST(source_persona_id, target_persona_id), GREATEST(source_persona_id, target_persona_id), link_type);""")):
                db = pg.fresh("links_stricter_" + str(len(stopped)), rule)
                empty = pg.dump(db)
                for name in FILES:
                    rc, err = load(db, name)
                    if rc == 0:
                        problems.append(f"{label}: {name} loaded, so this export has no rows that such a rule refuses; the README sentence needs another look")
                        pg.must(db, sql_file(out, TEARDOWN[name]), "teardown")
                    elif 'duplicate key value violates unique constraint "stricter"' not in err:
                        problems.append(f"{label}: {name} failed for another reason: {err[-200:]}")
                    if pg.dump(db) != empty:
                        problems.append(f"{label}: {name} left rows behind although it stopped")
                stopped.append(label)
            return problems, (f"{q['rows']} links: unique per (source, target, link_type), no self-link, no empty end ({q['directed']} source-target combinations, "
                              f"{q['pairs']} pairs when direction is ignored); both files load when the table enforces exactly that; with a stricter rule "
                              f"({'; '.join(stopped)}) each file stops on that constraint and pg_dump is identical to the empty schema")
        check("r8c", "persona_links: what the files rely on, and what a stricter rule does", link_rules)

        def avatar_list():
            listed = open(os.path.join(out, "avatar_objects.txt"), encoding="utf-8").read().splitlines()
            in_pg = {r["avatar_path"]: r["file"] for r in pg.query(DB, """SELECT p.avatar_path, CASE WHEN t.summary LIKE 'Public figure (%' THEN '02' ELSE '01' END AS file
                                                                         FROM public.personas p JOIN public.threat_actors t ON t.id = p.actor_id WHERE p.avatar_path IS NOT NULL""")}
            problems = []
            if len(listed) != len(set(listed)) or set(listed) != set(in_pg) or listed != manifest["avatars"]["paths"]:
                problems.append(f"avatar_objects.txt lists {len(listed)} paths, personas.avatar_path has {len(in_pg)}, manifest {len(manifest['avatars']['paths'])}")
            problems += [f"{path} is not a file under avatars/" for path in listed if not os.path.isfile(os.path.join(out, "avatars", path))][:3]
            if "01" in in_pg.values():
                problems.append("a cyber-cohort persona has an avatar object")
            return problems, f"avatar_objects.txt lists {len(listed)} object paths = every personas.avatar_path in Postgres = the files under avatars/; all belong to file 02"
        check("r7e", "avatar_objects.txt lists the bucket objects to remove", avatar_list)

        # ---------------------------------------------------------------- r9
        def pgp():
            problems, shown_as, linked, readme_lines, asked, expired = [], [], [], [], [], 0
            rows = pg.query(DB, """SELECT p.handle, p.notes, t.name AS actor, k.fingerprint, j.proof::text AS proof, j.proof_url,
                                          encode(convert_to(k.armored_key, 'UTF8'), 'hex') AS bytes
                                   FROM public.persona_pgp_keys j JOIN public.personas p ON p.id = j.persona_id
                                   JOIN public.pgp_keys k ON k.id = j.pgp_key_id JOIN public.threat_actors t ON t.id = p.actor_id ORDER BY p.handle""")
            got = {(r["handle"], r["fingerprint"]) for r in rows}
            in_lite = {(f"{r['platform']}:{shown(r)}", r["fingerprint"]): r for r in lite.execute(
                """SELECT p.platform, p.handle, p.person_id, p.raw_blob_path, per.display_name, f.fingerprint, f.armored_key, f.raw_path, f.fetched_at,
                          k.proof, k.proof_url, k.evidence_snippet, k.evidence_raw_path, k.profile_link_raw_path, k.profile_link_snippet
                   FROM profile_pgp_key k JOIN pgp_key f USING(pgp_key_id) JOIN profile p USING(profile_id) JOIN person per USING(person_id)""")}
            if got != set(in_lite):
                problems.append(f"attachments in Postgres {sorted(got)} != SQLite {sorted(in_lite)}")
            reviewed = os.path.join(repo, "data", "enrichment", "pgp.json")
            if os.path.isfile(reviewed):
                listed = set()
                for entry in json.load(open(reviewed, encoding="utf-8")):
                    source = lite.execute("SELECT platform, handle FROM profile WHERE platform = ? AND handle_normalized = ?",
                                          (entry["platform"], entry["handle_normalized"])).fetchone()
                    listed.add((f"{entry['platform']}:{shown(source)}", entry["fingerprint"]))
                if got != listed:
                    problems.append(f"attachments in Postgres {sorted(got)} != data/enrichment/pgp.json {sorted(listed)}")
            bad = pg.query(DB, "SELECT count(*) AS n FROM public.pgp_keys WHERE fingerprint !~ '^[0-9A-F]{40}$'")[0]["n"]
            if bad:
                problems.append(f"{bad} fingerprints are not 40 uppercase hexadecimal characters")
            for r in rows:
                source, label = in_lite.get((r["handle"], r["fingerprint"])), f"{r['handle']} key {r['fingerprint']}"
                if source is None:
                    continue
                diff(problems, label, "actor", r["actor"], source["display_name"])
                diff(problems, label, "proof", (r["proof"], r["proof_url"]), (source["proof"], source["proof_url"]))
                stored = bytes.fromhex(r["bytes"]) if r["bytes"] is not None else None
                if stored is None:
                    problems.append(f"{label}: armored_key is NULL"); continue
                if stored != source["armored_key"].encode():
                    problems.append(f"{label}: armored_key bytes differ from SQLite")
                if source["raw_path"] and stored != open(os.path.join(repo, source["raw_path"]), "rb").read():
                    problems.append(f"{label}: armored_key bytes differ from the saved key file {source['raw_path']}")
                if not stored.endswith(b"-----END PGP PUBLIC KEY BLOCK-----\n"):
                    problems.append(f"{label}: armored_key does not end with the END line and one line break")
                computed = openpgp_v4_fingerprint(stored.decode())
                if computed != r["fingerprint"]:
                    problems.append(f"{label}: the stored key has fingerprint {computed}")
                # the saved proof page must show the snippet and the key: its fingerprint, its 64-bit key id or the key block
                proof_page = saved_file(repo, source["evidence_raw_path"])
                if proof_page is None:
                    problems.append(f"{label}: no saved copy of the proof page {source['proof_url']} ({source['evidence_raw_path']!r})")
                else:
                    seen = re.sub(r"\s+", "", html.unescape(re.sub(r"<[^>]*>", "", proof_page)))
                    block = "".join(line.strip() for line in stored.decode().strip().splitlines()[1:-1] if line.strip() and ":" not in line and not line.startswith("="))
                    how = ("the fingerprint" if r["fingerprint"] in seen.upper() else "the 64-bit key id" if r["fingerprint"][-16:] in seen.upper()
                           else "the key block" if block in seen else None)
                    if not source["evidence_snippet"] or source["evidence_snippet"] not in proof_page:
                        problems.append(f"{label}: evidence_snippet is not in the saved proof page")
                    if how is None:
                        problems.append(f"{label}: the saved proof page shows neither the fingerprint, its last 16 digits nor the key block")
                    shown_as.append(f"{r['handle']}: {how}")
                # a proof page on a host that is none of the subject's profiles must be linked from the profile's own saved page
                hosts = {re.sub(r"^www\.", "", re.sub(r"^[a-z]+://", "", u[0].lower()).split("/")[0])
                         for u in lite.execute("SELECT canonical_url FROM profile WHERE person_id = ?", (source["person_id"],))}
                where = re.sub(r"^www\.", "", re.sub(r"^[a-z]+://", "", source["proof_url"].lower())).rstrip("/")
                if where.split("/")[0] in hosts:
                    if source["profile_link_raw_path"]:
                        problems.append(f"{label}: a profile link is stored although the proof page is on the subject's own host")
                else:
                    own_page = saved_file(repo, source["profile_link_raw_path"])
                    if own_page is None or os.path.dirname(source["profile_link_raw_path"]) != os.path.dirname(source["raw_blob_path"] or "?"):
                        problems.append(f"{label}: the proof page is on {where.split('/')[0]}, not a host of the subject's profiles, and no saved page of the profile links to it")
                    elif not source["profile_link_snippet"] or source["profile_link_snippet"] not in own_page or where not in source["profile_link_snippet"].lower():
                        problems.append(f"{label}: profile_link_snippet is not in {source['profile_link_raw_path']} or does not name {where}")
                    else:
                        linked.append(f"{r['handle']} -> {where}")
                # what the key block says about its own validity must be in the manifest, the notes and the README
                created, expires, _ = openpgp_dates(stored.decode())
                fetched = instant(source["fetched_at"]).astimezone(utc)
                told = [k for k in stats["pgp"] if (k["persona"], k["fingerprint"]) == (r["handle"], r["fingerprint"])]
                if len(told) != 1 or (instant(told[0]["key_created_at"]), instant(told[0]["key_expires_at"]), told[0]["expired_when_fetched"],
                                      told[0]["profile_links_to_proof_page"]) != (created, expires, bool(expires and expires < fetched), bool(source["profile_link_raw_path"])):
                    problems.append(f"{label}: manifest.stats.pgp does not give created {created}, expires {expires}: {told}")
                sentence = [value for key, value in read_notes(r["notes"]) if key == "PGP key" and value.startswith(r["fingerprint"])]
                if len(sentence) != 1 or (f"expired on {expires:%Y-%m-%d}, before we fetched it" if expires and expires < fetched else
                                          f"expires on {expires:%Y-%m-%d}" if expires else "states no expiry date") not in sentence[0]:
                    problems.append(f"{label}: the persona's notes do not state the key's expiry: {sentence}")
                life = (f"created `{created:%Y-%m-%d}`, " + (f"**expired `{expires:%Y-%m-%d}`, before we fetched it** (`{fetched:%Y-%m-%d}`)" if expires and expires < fetched
                                                          else f"expires `{expires:%Y-%m-%d}`" if expires else "no expiry date"))
                readme_lines.append(f"  - `{r['handle']}`: fingerprint `{r['fingerprint']}`, proof `{r['proof']}`, seen at {r['proof_url']}"
                                    + (", a page this profile links to" if source["profile_link_raw_path"] else "") + f"; {life}")
                expired += bool(expires and expires < fetched)
                if shutil.which("gpg") and source["raw_path"]:                   # a second opinion, when GnuPG is installed
                    home = tempfile.mkdtemp(prefix="gnupg-", dir=work)
                    os.chmod(home, 0o700)
                    g = run(["gpg", "--homedir", home, "--batch", "--no-tty", "--show-keys", "--with-colons", os.path.join(repo, source["raw_path"])])
                    pub = next((line.split(":") for line in g.stdout.decode(errors="replace").splitlines() if line.startswith("pub:")), None)
                    if pub is None:
                        problems.append(f"{label}: gpg cannot read the saved key file")
                    else:
                        asked.append(r["handle"])
                        if (int(pub[5]), int(pub[6]) if pub[6] else None) != (int(created.timestamp()), int(expires.timestamp()) if expires else None):
                            problems.append(f"{label}: gpg reads created {pub[5]} expires {pub[6] or 'never'}, this file reads {created} / {expires}")
            if not rows:
                problems.append("no persona_pgp_keys rows")
            readme_text = open(os.path.join(out, "README.md"), encoding="utf-8").read()
            problems += [f"README does not have the line {line!r:.120}" for line in readme_lines if line + "\n" not in readme_text]
            if not re.search(rf"\b{expired} keys? had already expired when we fetched it\.", readme_text):
                problems.append(f"README does not say that {expired} key(s) had expired when fetched")
            return problems, (f"{len(rows)} attachments: " + ", ".join(f"{r['handle']} -> {r['fingerprint']}" for r in rows) + "; as in SQLite and "
                              "data/enrichment/pgp.json; fingerprints are 40 uppercase hex and equal the fingerprint computed here from the stored key; "
                              "armored_key is byte-identical to SQLite and to the saved key file, final line break included; every saved proof page holds its "
                              f"evidence snippet and shows the key ({'; '.join(shown_as)}); proof pages on another host are linked from the profile's own saved "
                              f"page ({'; '.join(linked) or 'none'}); creation and expiry read here from the key block are in the manifest, the persona's notes "
                              f"and the README ({expired} expired before it was fetched)"
                              + (f"; gpg --show-keys agrees for {len(asked)} keys" if asked else "; gpg is not installed, so no second opinion on the dates"))
        check("r9a", "PGP keys attach to the right personas; fingerprint and armored key intact", pgp)

        def youtube_dates():
            problems = []
            got = {r["post"]: r for r in pg.query(DB, """SELECT metadata->>'platform_post_id' AS post, metadata->>'platform' AS platform, posted_at
                                                         FROM public.messages WHERE metadata->>'posted_at_source' = 'rss_published'""")}
            source = {r["platform_post_id"]: r for r in lite.execute("""SELECT o.platform_post_id, o.posted_at, p.platform FROM post o JOIN profile p USING(profile_id)
                                                                        WHERE o.posted_at_src = 'rss_published'""")}
            if set(got) != set(source):
                problems.append(f"{len(got)} messages say rss_published, SQLite has {len(source)} such posts")
            problems += [f"{post}: platform is {r['platform']}" for post, r in got.items() if r["platform"] != "youtube"][:3]
            problems += [f"{post}: posted_at {r['posted_at']} != SQLite {source[post]['posted_at']}" for post, r in got.items()
                         if post in source and instant(r["posted_at"]) != instant(source[post]["posted_at"])][:3]
            other = pg.query(DB, """SELECT count(*) AS n FROM public.messages WHERE metadata->>'platform' = 'youtube'
                                    AND metadata->>'posted_at_source' <> 'rss_published'""")[0]["n"]
            undated = one("SELECT count(*) FROM post o JOIN profile p USING(profile_id) WHERE p.platform = 'youtube' AND o.posted_at IS NULL")
            detail = f"{len(got)} YouTube messages have posted_at_source rss_published and the posted_at of SQLite"
            reviewed = os.path.join(repo, "data", "enrichment", "youtube_dates.json")
            if os.path.isfile(reviewed):
                entries, feeds, in_feed = json.load(open(reviewed, encoding="utf-8")), {}, 0
                if {e["platform_post_id"] for e in entries} != set(got) or len(entries) != len(got):
                    problems.append(f"data/enrichment/youtube_dates.json lists {len(entries)} posts, {len(got)} are exported")
                for e in entries:
                    r = got.get(e["platform_post_id"])
                    if r and instant(r["posted_at"]) != instant(e["posted_at"]):
                        problems.append(f"{e['platform_post_id']}: posted_at differs from youtube_dates.json")
                    path = os.path.join(repo, e["evidence_path"])
                    if path not in feeds:
                        text = open(path, encoding="utf-8").read() if os.path.isfile(path) else ""
                        feeds[path] = {m.group(1): m.group(2) for entry in text.split("<entry>")[1:]
                                       for m in [re.search(r"<yt:videoId>([^<]+)</yt:videoId>.*?<published>([^<]+)</published>", entry, re.DOTALL)] if m}
                    published = feeds[path].get(e["platform_post_id"])
                    if r and published and instant(published) == instant(r["posted_at"]):
                        in_feed += 1
                    else:
                        problems.append(f"{e['platform_post_id']}: the saved feed {e['evidence_path']} does not give this date")
                detail += f", of youtube_dates.json ({len(entries)} entries) and of the <published> element in the {len(feeds)} saved channel feeds ({in_feed} found)"
            return problems, detail + f"; {other} YouTube messages have another date source; {undated} YouTube posts have no date and are not exported"
        check("r9b", "YouTube posts dated from the channel feed export as rss_published", youtube_dates)

        def skipped_posts():
            problems = []
            listed = [s for s in manifest["skipped"] if s["table"] == "messages"]
            reasons = manifest["skip_reasons"]
            problems += [f"post {s['source'].get('post_id')}: no reason text" for s in listed if not reasons.get(s["reason"], "").strip()][:3]
            want = {r[0]: r[1] for r in lite.execute(f"""SELECT o.post_id, CASE WHEN p.platform = 'official_record' THEN 'official_record_profile' ELSE 'message_posted_at_missing' END
                                                         FROM post o JOIN profile p USING(profile_id) WHERE p.platform = 'official_record' OR NOT {DATED}""")}
            have = {s["source"]["post_id"]: s["reason"] for s in listed}
            if have != want or len(listed) != len(have):
                problems.append(f"manifest lists {len(listed)} skipped posts, SQLite has {len(want)} posts that cannot be exported; "
                                f"missing {sorted(set(want) - set(have))[:5]}, extra {sorted(set(have) - set(want))[:5]}")
            total = one("SELECT count(*) FROM post")
            if len(messages) + len(want) != total:
                problems.append(f"{len(messages)} exported + {len(want)} skipped != {total} posts")
            for s in listed:
                row = lite.execute("SELECT o.platform_post_id, o.posted_at, p.platform, p.handle FROM post o JOIN profile p USING(profile_id) WHERE o.post_id = ?",
                                   (s["source"]["post_id"],)).fetchone()
                if row is None or (row["platform"], row["handle"], row["platform_post_id"]) != (s["source"]["platform"], s["source"]["handle"], s["source"]["platform_post_id"]):
                    problems.append(f"skipped post {s['source']['post_id']}: the manifest entry does not describe that post")
            per = {}
            for s in listed:
                per[(s["source"]["platform"], s["reason"])] = per.get((s["source"]["platform"], s["reason"]), 0) + 1
            return problems, (f"{total} posts = {len(messages)} messages + {len(listed)} listed under 'skipped' with a reason ("
                              + ", ".join(f"{n} {platform}: {reason}" for (platform, reason), n in sorted(per.items())) + ")")
        check("r9c", "every post that is not exported is in the manifest with its reason", skipped_posts)

        # ---------------------------------------------------------------- r10
        def readme():
            text = open(os.path.join(out, "README.md"), encoding="utf-8").read()
            problems, explained = [], bytearray(len(text))          # explained[i] = 1: character i is accounted for

            def mark(span):
                explained[span[0]:span[1]] = b"\x01" * (span[1] - span[0])

            def pg_count(sql):
                return pg.query(DB, f"SELECT count(*) AS n FROM {sql}")[0]["n"]
            for name, db in ((FILES[0], "only01"), (FILES[1], "only02")):
                got = pg.counts(db)
                block = f"`{name}`\n\n| Table | Rows |\n|---|---|\n" + "\n".join(f"| `{t}` | {got[t]} |" for t in TABLES) + "\n"
                if block not in text:
                    problems.append(f"the row-count table of {name} does not show the counts in Postgres")
                else:
                    mark((text.index(block), text.index(block) + len(block)))
            for name in FILES + tuple(TEARDOWN.values()):
                if f'psql "<connection string>" -v ON_ERROR_STOP=1 -f {name}' not in text:
                    problems.append(f"no psql command line for {name}")
            scan = scan_notes()
            sizes = {name: os.path.getsize(os.path.join(out, name)) for name in FILES}
            larger = max(sizes, key=sizes.get)
            n_avatars = pg_count("public.personas WHERE avatar_path IS NOT NULL")
            archived = {}
            for s in exported_profiles.values():
                if s["visibility"] == "public" and s["archived"]:
                    archived[s["source_method"]] = archived.get(s["source_method"], 0) + 1
            basis = {r[0]: r[1] for r in lite.execute("SELECT motivation_basis, count(*) FROM person WHERE motivation <> 'unknown' GROUP BY 1")}
            posts = lite.execute(f"""SELECT o.text, p.platform, per.cohort FROM post o JOIN profile p USING(profile_id) JOIN person per USING(person_id)
                                     WHERE p.platform <> 'official_record' AND {DATED}""").fetchall()
            long_posts = sum(1 for o in posts if was_cut(o["text"]))
            by_rule, no_text, with_text = {}, {}, set()
            for o in posts:
                if o["text"] is None:
                    group = by_rule if o["cohort"] in ("cyber_attributed", "cyber_group") else no_text
                    group[DISPLAY[o["platform"]]] = group.get(DISPLAY[o["platform"]], 0) + 1
                else:
                    with_text.add(o["platform"])
            silent = sorted(DISPLAY[platform] for platform in {o["platform"] for o in posts} - with_text)
            link_counts = pg.query(DB, """SELECT count(*) AS rows, count(DISTINCT (source_persona_id, target_persona_id)) AS directed,
                                                 count(DISTINCT (LEAST(source_persona_id, target_persona_id), GREATEST(source_persona_id, target_persona_id))) AS pairs
                                          FROM public.persona_links""")[0]
            figures = one("SELECT count(*) FROM person WHERE cohort = 'public_figure'")
            rounded = sum(1 for s in exported_profiles.values() if s["follower_count"] is not None and s["follower_count_exact"] != 0 and approximate(s))
            moved = sum(1 for i, s in exported_profiles.items() if s["platform"] != "alias" and expected_url(s) != s["canonical_url"])
            kinds = {}
            for s in exported_profiles.values():
                if s["profile_id"] in target_notes:
                    kinds[target_notes[s["profile_id"]]["kind"]] = kinds.get(target_notes[s["profile_id"]]["kind"], 0) + 1
            carriage = (one("SELECT count(*) FROM profile WHERE platform <> 'official_record' AND (coalesce(display_name, '') || coalesce(bio, '') || coalesce(location, '') || coalesce(website_url, '')) LIKE '%' || char(13) || '%'")
                        + sum(1 for o in posts if o["text"] and "\r" in o["text"]))
            links = lite.execute(f"""SELECT sum(a.platform IN ('official_record','alias') OR coalesce(b.platform IN ('official_record','alias'), 0)),
                                            sum(l.from_profile_id = l.to_profile_id AND a.platform NOT IN ('official_record','alias'))
                                     FROM link l JOIN profile a ON a.profile_id = l.from_profile_id LEFT JOIN profile b ON b.profile_id = l.to_profile_id""").fetchone()
            undated = one(f"SELECT count(*) FROM post o JOIN profile p USING(profile_id) WHERE p.platform <> 'official_record' AND NOT {DATED}")
            n_people, n_keys = len(people), pg_count("public.pgp_keys")
            facts = {
                "size of the larger file": (rf"`{re.escape(larger)}` is the larger file\s+\((\d+) bytes, `[^`]+` has (\d+)\)", (sizes[larger], min(sizes.values()))),
                "avatar count": (r"Avatar files: (\d+)\.", (n_avatars,)),
                "avatars to upload": (r"(\d+) pictures, all for personas", (n_avatars,)),
                "avatar objects": (r"lists the (\d+) object paths", (n_avatars,)),
                "contact lines changed": (r"\((\d+) lines? in (\d+) personas? changed: (\d+) e-mail address(?:es)?, (\d+) numbers?\)",
                                          (scan["changed"], scan["personas"], scan["emails"], scan["phones"])),
                "phone-like rule": (r"a run of\s+(\d+) or more digits", (7,)),
                "public figures in threat_actors": (r"puts (\d+) public figures into the table named `threat_actors`", (figures,)),
                "cross-actor links": (r"contains (\d+) cross-actor links", (len(relations),)),
                "skipped relations": (r"\| `persona_links` \| (\d+) \| at least one named actor", (len(missing_alias),)),
                "link rows": (r"Our files hold (\d+) link rows", (link_counts["rows"],)),
                "link pairs": (r"the rows cover (\d+) different source-target combinations, and (\d+) pairs when\s+direction is ignored", (link_counts["directed"], link_counts["pairs"])),
                "LinkedIn handles": (r"part of its URL \((\d+) handles?\)", (sum(1 for s in exported_profiles.values() if shown(s) != s["handle"]),)),
                "public figures with an undeclared account": (r"For (\d+) subjects? it names instead the (\d+) accounts? for which we hold no declaration",
                                                              (len(undeclared), sum(len(v) for v in undeclared.values()))),
                "allegations among the motivations": (r"(\d+) of the (\d+) values are allegations", (basis.get("official_statement", 0), sum(basis.values()))),
                "rounded follower counts found in the payload": (r"This includes (\d+) accounts? whose page gave a rounded count", (rounded,)),
                "profile_url from the declaration": (r"For (\d+) of them `profile_url` is the URL as the subject's page declares it", (moved,)),
                "attribution lines": (r"\*\*(\d+) accounts? of the cyber cohort that no declared link reaches\*\*", (kinds.get("attribution", 0),)),
                "caveat lines": (r"\*\*(\d+) personas? with a `Caveat:` line\*\*", (kinds.get("caveat", 0),)),
                "empty excerpts": (r"`excerpt` is empty for (\d+) messages?\.", (sum(by_rule.values()) + sum(no_text.values()),)),
                "empty excerpts by rule": (r"not store their post text\s+\((\d+) messages?: ", (sum(by_rule.values()),)),
                "empty excerpts without text": (r"For the other (\d+) our database has no text", (sum(no_text.values()),)),
                "keys expired when fetched": (r"(\d+) keys? had already expired when we fetched it", (sum(1 for k in stats["pgp"] if k["expired_when_fetched"]),)),
                "carriage returns": (r"written as a line feed \((\d+) texts? here", (carriage,)),
                "last_seen dated": (r"read the live profile \((\d+) personas\)", (pg_count("public.personas WHERE last_seen IS NOT NULL"),)),
                "last_seen not collected": (r"empty for the (\d+) rows we did not\s+collect", (sum(1 for s in exported_profiles.values() if s["visibility"] != "public"),)),
                "last_seen archive": (r"instead of the live site: (\d+)\b", (sum(archived.values()),)),
                "sourced motivations": (r"(\d+) of (\d+) actors have another value", (sum(basis.values()), n_people)),
                "motivation from a plea, conviction or sentencing": (r"- (\d+) × `Motivation: <value>, stated in an official record", (basis.get("official_adjudicated", 0),)),
                "motivation alleged": (r"- (\d+) × `Motivation: <value>, alleged by the government", (basis.get("official_statement", 0),)),
                "motivation self-described": (r"- (\d+) × `Motivation: <value>, by the group's own description", (basis.get("self_described", 0),)),
                "updated_at fallback": (r"update time \((\d+) of (\d+) actors\)", (one("SELECT count(*) FROM person WHERE updated_at IS NULL"), n_people)),
                "pinned": (r"`metadata\.is_pinned = true` \((\d+) messages?\)", (pg_count("public.messages WHERE metadata ? 'is_pinned'"),)),
                "excerpt length": (r"cut to (\d+) UTF-16 code units", (500,)),
                "excerpt length, again": (r"post text beyond (\d+) UTF-16 code units", (500,)),
                "truncated messages": (r"\((\d+) messages?; `metadata\.truncated`", (long_posts,)),
                "undated posts": (r"is left out \((\d+) here\)", (undated,)),
                "not collected": (r"For (\d+) accounts the last line is", (one("SELECT count(*) FROM profile WHERE visibility = 'not_collected' AND platform NOT IN ('alias', 'official_record')"),)),
                "aliases": (r"`Official-record alias`\*\* \((\d+) rows\)", (one("SELECT count(*) FROM profile WHERE platform = 'alias'"),)),
                "PGP keys": (r"(\d+) keys? and (\d+) rows? in `persona_pgp_keys`", (n_keys, pg_count("public.persona_pgp_keys"))),
                "fingerprint length": (r"`fingerprint` is (\d+) uppercase", (40,)),
                "left out: undated posts": (r"\| `messages` \| (\d+) \| the post has no stored date", (undated,)),
                "left out: self links": (r"\| `persona_links` \| (\d+) \| the link points from a profile to itself", (links[1],)),
                "left out: links of official records and aliases": (r"\| `persona_links` \| (\d+) \| the evidence is carried in the alias", (links[0],)),
                "left out: government pages": (r"\| `personas` \| (\d+) \| profile rows with platform 'official_record'", (one("SELECT count(*) FROM profile WHERE platform = 'official_record'"),)),
            }
            # sentences the README leaves out when there is nothing to say
            optional = ("skipped relations", "LinkedIn handles", "public figures with an undeclared account", "rounded follower counts found in the payload",
                        "profile_url from the declaration", "attribution lines", "caveat lines")
            for what, (pattern, want) in facts.items():
                found = re.search(pattern, text)
                if not found:
                    if what not in optional or any(want):
                        problems.append(f"README: no sentence for {what}")
                    continue
                if tuple(int(g) for g in found.groups()) != tuple(want):
                    problems.append(f"README {what}: says {found.groups()}, computed here {want}")
                for group in range(1, len(found.groups()) + 1):
                    mark(found.span(group))
            said = {}
            for found in re.finditer(r"(\d+) with collection method `([^`]+)`", text):
                said[found.group(2)] = int(found.group(1))
                mark(found.span(1))
            if said != archived:
                problems.append(f"README archive copies per method: says {said}, computed here {archived}")
            sources = {}
            for r in pg.query(DB, "SELECT metadata->>'posted_at_source' AS source, metadata->>'platform' AS platform, count(*) AS n FROM public.messages GROUP BY 1, 2"):
                sources.setdefault(r["source"], {})[DISPLAY[r["platform"]]] = r["n"]
            said = {}
            for found in re.finditer(r"^  - `(\w+)` \(([^()]+)\): ", text, re.MULTILINE):
                for item in re.finditer(r"([^,]+?) (\d+)(?:, |$)", found.group(2)):
                    said.setdefault(found.group(1), {})[item.group(1)] = int(item.group(2))
                    mark((found.start(2) + item.start(2), found.start(2) + item.end(2)))
            if said != sources:
                problems.append(f"README posted_at sources: says {said}, Postgres has {sources}")
            for what, counts in (("not store their post text", by_rule), ("our database has no text", no_text)):   # per platform, in brackets
                found = re.search(re.escape(what) + r"\s+\((?:\d+ messages?: )?([^()]*)\)", text)
                said = {}
                for item in re.finditer(r"([^,]+?) (\d+)(?:, |$)", found.group(1) if found else ""):
                    said[item.group(1)] = int(item.group(2))
                    mark((found.start(1) + item.start(2), found.start(1) + item.end(2)))
                if said != counts:
                    problems.append(f"README empty excerpts ({what}): says {said}, computed here {counts}")
            for table in DUMP:                                    # the README remark on uuid defaults names exactly these columns
                for column, _, _, default in DUMP[table]:
                    if (default == UUID and column in DUMP_KEYS[table][2]) != (f"`{table}.{column}`" in text.split("default to a random UUID")[-1].split("\n\n")[0]):
                        problems.append(f"README, uuid defaults on foreign keys: {table}.{column} is listed wrongly or missing")
            if silent and f"No message of {' or '.join(silent)} has an excerpt in either file." not in text:
                problems.append(f"README does not say that no message of {silent} has an excerpt")
            short = text.split("## Short version")[1].split("\n## ")[0]
            for needed in (f"puts {figures} public figures into the table named `threat_actors`", f"load only `{FILES[0]}`", "list and search them as actors",
                           "run the three catalog queries", "run the teardown files of the export you loaded before"):
                if needed not in short:
                    problems.append(f"README, short version, does not say {needed!r}")
            for handle in [h for handles in undeclared.values() for h in handles] + [x["handle"] for x in stats["personas"]["target_list_notes"]]:
                if f"`{handle}`" not in text:
                    problems.append(f"README does not name {handle}")
            for needed in ("--handle-mode raw", "unique (platform, handle)", "`<platform>:<handle>`", "avatar_objects.txt", "upload_avatars.mjs",
                           "comp426 teardown stopped", "threat_actors_name_key", "personas_handle_key", "pgp_keys_fingerprint_key",
                           "SQL editor", "if the editor refuses it, use `psql`", NOT_COLLECTED, CONTACT, "`(user_id, actor_id)`", "`personas.metadata jsonb`",
                           "## Before you load", *CATALOG, "`LOCK TABLE ... IN SHARE ROW EXCLUSIVE MODE`", "## Loading a newer export later",
                           "an `updated_at` trigger of yours does not", "The files use LF line endings and no carriage return", "`gen_random_uuid()`",
                           "`messages.signing_key_id`", "can contain the age or the place of residence", "name(at)host(dot)com",
                           "so a filter on that column mixes them with the others"):
                if needed not in text:
                    problems.append(f"README does not mention {needed!r}")
            for r in pg.query(DB, "SELECT p.handle, k.fingerprint FROM public.persona_pgp_keys j JOIN public.personas p ON p.id = j.persona_id JOIN public.pgp_keys k ON k.id = j.pgp_key_id"):
                if f"`{r['handle']}`: fingerprint `{r['fingerprint']}`" not in text:
                    problems.append(f"README does not list the key of {r['handle']}")
            if re.search(r"not fetched|\b\d+(?:[.,]\d+)?\s?(?:MB|KB|GB|MiB|megabytes?)\b|size limit", text, re.IGNORECASE):
                problems.append("README says 'not fetched' or claims a size limit")
            # every other number must be a name, not a count: code, file names, the course number, list and heading numbers
            for pattern in (r"```.*?```", r"`[^`\n]*`", r"COMP 426", r"SHA-256", r"UTF-16", r"^#+ \d+\.", r"^\d+\. "):
                for found in re.finditer(pattern, text, re.DOTALL | re.MULTILINE):
                    mark(found.span())
            loose = [found for found in re.finditer(r"\d+", text) if not all(explained[found.start():found.end()])]
            problems += [f"README has a number this check cannot account for: {text[max(f.start() - 30, 0):f.end() + 20]!r}" for f in loose]
            return problems, (f"both row-count tables equal Postgres; {len(facts) + 4} sentences with numbers equal the numbers computed here and no other "
                              "number is in the text; psql command lines for the 4 SQL files; the short version warns that file 02 puts the public figures "
                              "into threat_actors and asks for the catalog queries; names the constraints, the teardown message and its lock, the handle rule, "
                              "what to do before a newer export and the optional schema changes; no size-limit claim")
        check("r10", "README numbers equal the data; commands, undo and reasons are there", readme)

        # ---------------------------------------------------------------- r11
        def newer_export():
            """An older export is one in which an account and a subject still had another key; then this export is loaded."""
            copy, older = os.path.join(work, "older.sqlite"), os.path.join(work, "older-out")
            with sqlite3.connect(copy) as writable:
                lite.backup(writable)
                account = writable.execute("""SELECT p.profile_id, p.platform, p.handle FROM profile p JOIN person per USING(person_id)
                                              WHERE per.cohort <> 'public_figure' AND p.visibility = 'public' AND p.platform NOT IN ('official_record', 'alias')
                                              AND EXISTS (SELECT 1 FROM post o WHERE o.profile_id = p.profile_id)
                                              AND EXISTS (SELECT 1 FROM link l WHERE l.from_profile_id = p.profile_id AND l.edge_type NOT LIKE 'same%')
                                              ORDER BY p.profile_id LIMIT 1""").fetchone()
                subject = writable.execute("SELECT person_id, slug, display_name FROM person WHERE cohort = 'public_figure' ORDER BY slug LIMIT 1").fetchone()
                if account is None or subject is None:
                    return ["no account or subject to rename in the copy"], ""
                writable.execute("UPDATE profile SET handle = handle || '_before', handle_normalized = handle_normalized || '_before' WHERE profile_id = ?", (account[0],))
                writable.execute("UPDATE person SET slug = slug || '-before' WHERE person_id = ?", (subject[0],))
            writable.close()
            p = exporter(older, "qualified", copy)
            if p.returncode != 0:
                return ["the older copy does not export: " + (p.stdout + p.stderr).decode(errors="replace").strip()[-200:]], ""
            problems = []
            pg.fresh("older")
            for name in FILES:
                rc, err = load("older", name, older)
                if rc != 0 or "ERROR" in err:
                    problems.append(f"older {name}: rc {rc} {err[-200:]}")
            # this export on top, without the old teardown: what the README warns about
            dirty = pg.clone("older", "older_then_newer")
            before = pg.dump(dirty)
            rc, err = load(dirty, FILES[1])
            if rc == 0 or 'duplicate key value violates unique constraint "threat_actors_name_key"' not in err or pg.dump(dirty) != before:
                problems.append(f"after a subject's slug changed, {FILES[1]} should stop on threat_actors_name_key against our older row and change nothing: rc {rc} {err[-160:]}")
            rc, err = load(dirty, FILES[0])
            stale = pg.query(dirty, f"SELECT count(*) AS n FROM public.personas WHERE handle = '{account[1]}:{account[2]}_before'")[0]["n"]
            if rc != 0 or stale != 1 or pg.counts(dirty)["personas"] != expected[FILES[0]]["personas"] + expected[FILES[1]]["personas"] + 1:
                problems.append(f"after an account was renamed, {FILES[0]} should load and leave the older persona beside the new one: rc {rc}, stale rows {stale}")
            # the documented way: the teardown files of the older export first
            for name in FILES:
                rc, err = pg.psql("older", sql_file(older, TEARDOWN[name]))
                if rc != 0 or "ERROR" in err:
                    problems.append(f"older {TEARDOWN[name]}: rc {rc} {err[-200:]}")
            loaded("older", *FILES)
            clean, fresh = pg.state("older"), pg.state(DB)
            problems += [f"{t}: after the older teardown and this load the table differs from a fresh load" for t in fresh if fresh[t] != clean[t]]
            return problems, (f"an older export (the same database with {account[1]}/{account[2]} under another handle and {subject[1]} under another slug) is "
                              f"loaded first. Loading this export on top: {FILES[1]} stops on threat_actors_name_key against our own older row and changes "
                              f"nothing; {FILES[0]} loads and the older persona stays beside the new one. With the older teardown files first, then this "
                              "export: all 9 tables equal a fresh load")
        check("r11", "a newer export after an older one: old teardown first gives a clean result", newer_export)
    except RuntimeError as error:
        results.append(("run", "validator could not finish", False, str(error)))
    finally:
        pg.stop()
        shutil.rmtree(work, ignore_errors=True)
        lite.close()

    width = max(len(title) for _, title, _, _ in results)
    print(f"intelosint export validation  db={db_path}  export={out}  postgres={IMAGE} ({pg.name}, port {pg.port}, removed)")
    print(f"{'check':5}  {'result':6}  {'what':{width}}  detail")
    for key, title, ok, detail in results:
        print(f"{key:5}  {'PASS' if ok else 'FAIL':6}  {title:{width}}  {detail}")
    failed = [key for key, _, ok, _ in results if not ok]
    print(f"RESULT: {'ALL ' + str(len(results)) + ' CHECKS PASS' if not failed else 'FAILED: ' + ', '.join(failed)}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
