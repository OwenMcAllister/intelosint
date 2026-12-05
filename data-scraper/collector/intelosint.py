"""Export data/personas.sqlite into the intelosint app's deployed Supabase schema.

Reads SQLite only. The mapping is specified in docs/DATA-STANDARD.md section 9; loop/validate_intelosint.py
loads the result into a real Postgres and checks it against the database with its own SQL.
The output depends only on the database and the cached avatar files, never on the clock.
"""
import base64
import binascii
import hashlib
import json
import re
import shutil
import sqlite3
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urlsplit

NS = uuid.uuid5(uuid.NAMESPACE_URL, "https://github.com/OwenMcAllister/intelosint")
FILES = ("01_threat_actors.sql", "02_public_figures.sql")
TEARDOWN = {FILES[0]: "91_teardown_threat_actors.sql", FILES[1]: "92_teardown_public_figures.sql"}
AVATAR_LIST = "avatar_objects.txt"
BUCKET = "persona-avatars"
CYBER_COHORTS = ("cyber_attributed", "cyber_reformed", "cyber_group")
PLATFORM = {
    "x": "X", "instagram": "Instagram", "youtube": "YouTube", "telegram": "Telegram", "twitch": "Twitch",
    "tiktok": "TikTok", "website": "Website", "facebook": "Facebook", "discord": "Discord", "vk": "VK",
    "linkedin": "LinkedIn", "bluesky": "Bluesky", "kick": "Kick", "linktree": "Linktree", "mastodon": "Mastodon",
    "taplink": "Taplink", "bip": "BiP", "gettr": "GETTR", "github": "GitHub", "kwai": "Kwai", "nsosyal": "NSosyal",
    "snapchat": "Snapchat", "truth_social": "Truth Social", "alias": "Official-record alias",
}
NOT_PERSONAS = ("official_record",)            # government pages, not accounts
NO_LINKS = ("official_record", "alias")        # their evidence lives in the alias notes and the actor summary
DECLARED = ("platform_verified_link", "self_declared_website_field", "self_declared_bio_url", "about_panel",
            "linktree", "hub_website", "post_link")
HEURISTIC = ("same_handle", "same_display_name", "same_avatar_phash")
LINK_TYPE = {**{e: "profile_cross_link" for e in DECLARED}, **{e: "other" for e in HEURISTIC}}
TITLE_PLATFORMS = ("twitch", "youtube")        # post.text is the video title there, not a message body
POST_TEXT_NOT_STORED = ("cyber_attributed", "cyber_group")   # DATA-STANDARD section 8: ids, URLs and dates only
EXCERPT_MAX = 500                               # UTF-16 code units, the way JavaScript counts a string's length
X_EPOCH_MS = 1288834974657
ARCHIVE_MARKS = ("web.archive.org", "wayback")  # in profile.source_url or source_method: read from an archive copy
NOT_COLLECTED = "Collection: declared by the subject on another page; profile data not collected."
SAME_SITE = {"twitter.com": "x.com"}            # hosts that are one site when two profile URLs are compared
HANDLE_PREFIX = {"linkedin": ("in/", "company/")}   # URL path parts some stored handles carry (DATA-STANDARD section 5)
EXACT_COUNT_IN_PAYLOAD = {"tiktok": ("statsV2", "followerCount")}   # where raw_json holds the unrounded follower count
FIGURE = ("Public figure ({category}). Not a threat actor: included as a benchmark subject for cross-platform account "
          "linking.")
ALL_DECLARED = " All linked accounts are self-declared by the subject."
NOT_ALL_DECLARED = (" Linked accounts are self-declared by the subject, except {handles}: this export holds no "
                    "declaration for {them}, and any link to {them} is a heuristic match.")
NOTE_WORDING = {"attribution": "Attribution: our target list notes: \"{note}\"",
                "caveat": "Caveat: our target list notes: \"{note}\""}
NO_DECLARATION = "Attribution: no link in this export declares this account. Our target list notes: \"{note}\""
SELF_SIGNATURES = (0x10, 0x11, 0x12, 0x13, 0x1F)  # OpenPGP: certifications of a user id, and a direct-key signature
ADJUDICATED = ("convicted", "pleaded_guilty")   # legal_status values that allow motivation_basis official_adjudicated
MOTIVATION_WORDING = {
    "official_adjudicated": "stated in an official record of a plea, conviction or sentencing",
    "official_statement": "alleged by the government and not adjudicated",
    "self_described": "by the group's own description",
}
# Contact details in the free-text lines of the notes (DATA-STANDARD 9.4). An address written "@user@host" is a
# fediverse handle, not e-mail.
CONTACT = "[contact removed]"
CONTACT_LINES = ("Display name", "Bio", "Location", "Website")   # what the subject typed; the other lines are ours
PHONE_MIN_DIGITS = 7
FINGERPRINT_HEX = 40                            # an OpenPGP v4 fingerprint, uppercase, no spaces
POSTED_AT_SOURCES = {                           # metadata.posted_at_source -> README sentence
    "platform": "the date the platform showed with the post",
    "snowflake": "computed from the X post id, which contains the time to the millisecond",
    "rss_published": "the `published` date of the video in the channel's own YouTube feed",
}
EMAIL = re.compile(r"(?<![\w@])\w[\w.%+\-]*@[\w\-]+(?:\.[\w\-]+)*\.[^\W\d_]{2,}")
# the same written out to dodge harvesters: name(at)host(dot)tld, name [at] host.tld
_AT, _DOT = r"\s*[(\[{<]\s*(?:at|@)\s*[)\]}>]\s*", r"\s*[(\[{<]\s*(?:dot|\.)\s*[)\]}>]\s*"
EMAIL_SPELLED = re.compile(r"(?<![\w@])\w[\w.%+\-]*" + _AT + r"[\w\-]+(?:(?:" + _DOT + r"|\.)[\w\-]+)+", re.IGNORECASE)
WEB_ADDRESS = re.compile(r"(?:[a-z][a-z0-9+.\-]*://|www\.)\S+|(?<![\w@.])(?:[\w\-]+\.)+[^\W\d_]{2,}/\S*", re.IGNORECASE)
_DIGITS = r"(?:\(\d{1,6}\)|\d)"             # one decimal digit of any script, or a bracketed group such as (495)
# a run may start after a non-word character, or right after a URL-encoded plus sign (phone=%2B7...)
PHONE = re.compile(r"(?:(?<![\w@])|(?<=%2[Bb]))[+\uff0b]?" + _DIGITS
                   + r"(?:[ \u00a0\u2009\u202f.\-\u2010-\u2015\u2212]{0,3}" + _DIGITS + r")+(?!\w)")
PHONE_LINK = re.compile(r"(?:wa\.me/|t\.me/|phone=|number=|tel=)(?:%2B)?$", re.IGNORECASE)
# table -> (primary key columns, all columns in INSERT order)
TABLES = {
    "threat_actors": (("id",), ("id", "name", "aliases", "summary", "motivation", "created_at", "updated_at")),
    "personas": (("id",), ("id", "actor_id", "platform", "handle", "profile_url", "avatar_path", "avatar_sha256",
                           "avatar_source_url", "first_seen", "last_seen", "notes", "created_at", "updated_at")),
    "pgp_keys": (("id",), ("id", "fingerprint", "armored_key", "created_at")),
    "persona_pgp_keys": (("persona_id", "pgp_key_id"), ("persona_id", "pgp_key_id", "proof", "proof_url", "created_at")),
    "persona_links": (("id",), ("id", "source_persona_id", "target_persona_id", "link_type", "rationale",
                                "evidence_url", "created_at")),
    "messages": (("id",), ("id", "persona_id", "posted_at", "url", "excerpt", "is_pgp_signed", "signing_key_id",
                           "metadata", "created_at")),
}
# A row is rewritten only when one of its other columns differs: a load that changes nothing must not touch a row, and
# a trigger of the target may own updated_at (it is still written, together with the rest, when the row does change).
NOT_COMPARED = ("updated_at",)
LOCKED = ("messages", "persona_links", "persona_pgp_keys", "personas", "pgp_keys", "watchlist", "threat_actors")
SKIP_REASONS = {
    "relation_endpoint_has_no_persona": "at least one named actor has no official-record alias persona",
    "official_record_profile": "profile rows with platform 'official_record' are government pages, not accounts",
    "link_touches_official_record_or_alias": "the evidence is carried in the alias persona notes and the actor summary",
    "link_self_loop": "the link points from a profile to itself",
    "link_target_not_collected": "the link target has no profile row, so there is no persona to point at",
    "message_posted_at_missing": "the post has no stored date and its id does not contain one; a date is never approximated",
    "pgp_key_without_persona": "the key is not attached to any exported persona",
}


class ExportError(Exception):
    """The data cannot be mapped by the rules; nothing is written."""


def uid(*parts):
    return str(uuid.uuid5(NS, ":".join(parts)))


def clean(value):
    """Postgres text cannot hold NUL; CRLF and a lone CR become LF, so the SQL files hold no carriage return and
    every way of delivering them (psql, an editor that rewrites line endings) stores the same text."""
    return value.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n") if isinstance(value, str) else value


def ts(value, what):
    """Stored ISO-8601 text -> one canonical UTC spelling; refuses a value without a time zone."""
    if value is None:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise ExportError(f"{what}: {value!r} is not an ISO-8601 timestamp")
    if parsed.tzinfo is None:
        raise ExportError(f"{what}: {value!r} has no time zone")
    return parsed.astimezone(timezone.utc).isoformat(timespec="microseconds")


def day(value, what):
    """The UTC date of a stored timestamp that carries a time zone; of anything else, the date as written."""
    if value is None:
        return None
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00")) if len(value) > 10 else None
    except ValueError:
        moment = None
    if moment is not None and moment.tzinfo is not None:
        return moment.astimezone(timezone.utc).date().isoformat()
    try:
        return date.fromisoformat(value[:10]).isoformat()
    except ValueError:
        raise ExportError(f"{what}: {value!r} does not start with a date")


def utf16_units(text):
    """Length of the text as JavaScript and UTF-16 count it: a character outside the basic plane counts twice."""
    return len(text) + sum(ch > "\uffff" for ch in text)


def excerpt_of(text):
    """-> (text cut to EXCERPT_MAX UTF-16 code units including the final ellipsis, True when it was cut)."""
    if utf16_units(text) <= EXCERPT_MAX:
        return text, False
    units, kept = 0, 0
    for ch in text:
        units += 2 if ch > "\uffff" else 1
        if units > EXCERPT_MAX - 1:
            break
        kept += 1
    return text[:kept] + "…", True


def url_key(url):
    """What two spellings of one profile URL share: host without www. (twitter.com = x.com) and path, lower case."""
    parts = urlsplit(url.strip())
    host = (parts.hostname or "").lower().removeprefix("www.")
    return SAME_SITE.get(host, host), parts.path.rstrip("/").lower()


def shown_handle(profile):
    """profile.handle without a URL path part some rows carry ('in/', 'company/' on LinkedIn)."""
    handle = profile["handle"]
    for prefix in HANDLE_PREFIX.get(profile["platform"], ()):
        if handle.lower().startswith(prefix) and len(handle) > len(prefix):
            return handle[len(prefix):]
    return handle


def followers_text(profile):
    """-> (text of the Followers line, True when the payload showed that a count flagged exact is rounded)."""
    count, rounded = profile["follower_count"], False
    where = EXACT_COUNT_IN_PAYLOAD.get(profile["platform"])
    if where and profile["follower_count_exact"] != 0:
        try:
            value = json.loads(profile["raw_json"] or "{}")
            for key in where:
                value = value[key]
            rounded = int(value) != count
        except (ValueError, KeyError, TypeError):
            rounded = False
    return f"{count}" + (" (approximate)" if profile["follower_count_exact"] == 0 or rounded else ""), rounded


# ----------------------------------------------------------------------------- OpenPGP: when a key says it expires
def key_packets(armored, what):
    """(tag, body) of every packet in an ASCII-armored public key block (RFC 4880 4.2, 6.2)."""
    lines = [line.strip() for line in armored.strip().splitlines()]
    if len(lines) < 3 or not lines[0].startswith("-----BEGIN PGP PUBLIC KEY BLOCK") or not lines[-1].startswith("-----END PGP PUBLIC KEY BLOCK"):
        raise ExportError(f"{what}: armored_key is not one PGP PUBLIC KEY BLOCK")
    lines = lines[1:-1]
    lines = lines[lines.index("") + 1:] if "" in lines else [line for line in lines if ":" not in line]
    try:
        data = base64.b64decode("".join(line for line in lines if not line.startswith("=")), validate=True)
    except (binascii.Error, ValueError):
        raise ExportError(f"{what}: armored_key is not valid base64")
    packets, i = [], 0
    try:
        while i < len(data):
            head = data[i]
            i += 1
            if not head & 0x80:
                raise ExportError(f"{what}: bad packet header in armored_key")
            if head & 0x40:                              # new format
                tag, first = head & 0x3F, data[i]
                if first < 192:
                    size, i = first, i + 1
                elif first < 224:
                    size, i = ((first - 192) << 8) + data[i + 1] + 192, i + 2
                elif first == 255:
                    size, i = int.from_bytes(data[i + 1:i + 5], "big"), i + 5
                else:
                    raise ExportError(f"{what}: partial-length packet in armored_key")
            else:                                        # old format
                tag, kind = (head >> 2) & 0x0F, head & 3
                if kind == 3:
                    size = len(data) - i
                else:
                    size, i = int.from_bytes(data[i:i + (1, 2, 4)[kind]], "big"), i + (1, 2, 4)[kind]
            if i + size > len(data):
                raise ExportError(f"{what}: truncated packet in armored_key")
            packets.append((tag, data[i:i + size]))
            i += size
    except IndexError:
        raise ExportError(f"{what}: truncated packet in armored_key")
    return packets


def subpackets(area):
    """{type: data} of a signature subpacket area (RFC 4880 5.2.3.1); the first subpacket of a type wins."""
    found, i = {}, 0
    while i < len(area):
        first = area[i]
        if first < 192:
            size, i = first, i + 1
        elif first < 255:
            size, i = ((first - 192) << 8) + area[i + 1] + 192, i + 2
        else:
            size, i = int.from_bytes(area[i + 1:i + 5], "big"), i + 5
        if size < 1 or i + size > len(area):
            raise IndexError
        found.setdefault(area[i] & 0x7F, area[i + 1:i + size])
        i += size
    return found


def key_times(armored, fingerprint, what):
    """-> (creation time, expiry time or None) as the key block itself states them (ISO 8601, UTC).

    The expiry is the key-expiration subpacket of the newest self-signature on the primary key or one of its user ids
    (RFC 4880 5.2.3.6). Signatures are read, not verified. Anything this cannot read stops the export.
    """
    packets = key_packets(armored, what)
    if not packets or packets[0][0] != 6 or packets[0][1][:1] != b"\x04":
        raise ExportError(f"{what}: armored_key does not start with a version 4 public key packet")
    primary = packets[0][1]
    if hashlib.sha1(b"\x99" + len(primary).to_bytes(2, "big") + primary).hexdigest().upper() != fingerprint:
        raise ExportError(f"{what}: the fingerprint is not that of the primary key in armored_key")
    created = int.from_bytes(primary[1:5], "big")
    newest = None
    for tag, body in packets[1:]:
        if tag == 14:                                    # subkeys follow: what comes now is not about the primary key
            break
        if tag != 2:
            continue
        if body[:1] != b"\x04":
            raise ExportError(f"{what}: a signature in armored_key is not version 4; its expiry cannot be read")
        try:
            hashed_size = int.from_bytes(body[4:6], "big")
            hashed = subpackets(body[6:6 + hashed_size])
            unhashed_size = int.from_bytes(body[6 + hashed_size:8 + hashed_size], "big")
            unhashed = subpackets(body[8 + hashed_size:8 + hashed_size + unhashed_size])
        except IndexError:
            raise ExportError(f"{what}: a signature in armored_key cannot be parsed")
        issuer = hashed.get(33, unhashed.get(33, b""))[1:].hex().upper() or None
        issuer_id = (hashed.get(16) or unhashed.get(16) or b"").hex().upper() or None
        own = issuer == fingerprint if issuer else issuer_id == fingerprint[-16:]
        if body[1] not in SELF_SIGNATURES or not own or 2 not in hashed:
            continue
        signed_at = int.from_bytes(hashed[2], "big")
        if newest is None or signed_at >= newest[0]:
            newest = (signed_at, int.from_bytes(hashed.get(9, b""), "big"))
    if newest is None:
        raise ExportError(f"{what}: armored_key has no self-signature; whether the key expires cannot be read")

    def iso(seconds):
        return (datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=seconds)).isoformat(timespec="seconds")
    return iso(created), iso(created + newest[1]) if newest[1] else None


def key_line(row):
    """The notes line for one PGP key of a persona (row: one entry of manifest.stats.pgp)."""
    link = " (this profile links to that page)" if row["profile_links_to_proof_page"] else ""
    if row["key_created_at"] is None:
        expiry = "no key block is stored, so its expiry is unknown"
    elif row["key_expires_at"] is None:
        expiry = "the key states no expiry date"
    elif row["expired_when_fetched"]:
        expiry = f"the key states that it expired on {row['key_expires_at'][:10]}, before we fetched it on {row['fetched_at'][:10]}"
    else:
        expiry = f"the key states that it expires on {row['key_expires_at'][:10]}"
    return f"PGP key: {row['fingerprint']}; proof {row['proof']} at {row['proof_url']}{link}; {expiry}"


def snowflake_time(post_id):
    """Creation time embedded in an X post id, or None when the id is not a snowflake."""
    if not post_id.isascii() or not post_id.isdigit() or int(post_id) < 2 ** 35:
        return None
    moment = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=(int(post_id) >> 22) + X_EPOCH_MS)
    return moment.isoformat(timespec="microseconds")


# ----------------------------------------------------------------------------- row builders
def motivation_text(person):
    """The summary sentence for a sourced motivation ('' for unknown); refuses one the data does not support."""
    slug, value, basis = person["slug"], person["motivation"], person["motivation_basis"]
    if value == "unknown":
        return ""
    if person["cohort"] == "public_figure":
        raise ExportError(f"person {slug}: a public figure has motivation {value!r}; motivations are for the cyber cohorts only")
    for field in ("motivation_basis", "motivation_quote", "motivation_source_url"):
        if not (person[field] or "").strip():
            raise ExportError(f"person {slug}: motivation is {value!r} but {field} is empty")
    if basis not in MOTIVATION_WORDING:
        raise ExportError(f"person {slug}: motivation_basis {basis!r} has no wording")
    adjudicated = person["legal_status"] in ADJUDICATED
    if basis == "official_adjudicated" and not adjudicated:
        raise ExportError(f"person {slug}: motivation_basis official_adjudicated needs legal_status "
                          f"{' or '.join(ADJUDICATED)}, but it is {person['legal_status']!r}")
    if basis == "official_statement" and adjudicated:
        raise ExportError(f"person {slug}: motivation_basis official_statement says 'not adjudicated', but legal_status "
                          f"is {person['legal_status']!r}")
    if basis == "self_described" and person["cohort"] != "cyber_group":
        raise ExportError(f"person {slug}: motivation_basis self_described is worded for groups only, cohort is {person['cohort']!r}")
    return (f" Motivation: {value}, {MOTIVATION_WORDING[basis]}: \"{person['motivation_quote']}\" "
            f"Source: {person['motivation_source_url']}")


def redact_contacts(text):
    """-> (text with e-mail addresses and phone-like digit runs replaced by CONTACT, e-mails replaced, runs replaced).

    A digit run inside a web address (a vk.com id, a trade link) is not a phone number and stays, except in the
    address forms that carry a phone number (wa.me/<number>, t.me/+<number>, ...phone=<number>). A run that starts
    inside a web address and goes on after it is two things: the part after the address is judged on its own.
    Nothing else changes.
    """
    text, emails = EMAIL.subn(CONTACT, text)
    text, spelled = EMAIL_SPELLED.subn(CONTACT, text)
    addresses = [found.span() for found in WEB_ADDRESS.finditer(text)]
    phones = 0

    def number(run):
        nonlocal phones
        if sum(ch.isdecimal() for ch in run) < PHONE_MIN_DIGITS:
            return run
        phones += 1
        return CONTACT

    def phone(found):
        run, start = found.group(0), found.start()
        address = next(((s, e) for s, e in addresses if s <= start < e), None)
        if address is None:
            return number(run)
        inside, after = run[:address[1] - start], run[address[1] - start:]
        if PHONE_LINK.search(text, address[0], start):
            inside = number(inside)
        return inside + PHONE.sub(lambda rest: number(rest.group(0)), after)

    return PHONE.sub(phone, text), emails + spelled, phones


def from_archive(profile):
    """True when the profile row was read, wholly or in part, from an Internet Archive copy instead of the live site."""
    where = f"{profile['source_url']} {profile['source_method']}".lower()
    return any(mark in where for mark in ARCHIVE_MARKS)


def actor_summary(person, undeclared=()):
    """undeclared: the exported handles of a public figure's accounts that no declared link of the export touches."""
    if person["cohort"] == "public_figure":
        motivation_text(person)                   # stops the export unless the motivation is 'unknown'
        if undeclared:
            claim = NOT_ALL_DECLARED.format(handles=", ".join(undeclared), them="it" if len(undeclared) == 1 else "them")
        else:
            claim = ALL_DECLARED
        return FIGURE.format(category=person["category"]) + claim
    for field in ("legal_status", "legal_status_summary", "legal_status_source_url"):
        if not person[field]:
            raise ExportError(f"person {person['slug']}: {field} is empty, the summary cannot be written")
    # legal_status_as_of is NULL where the source page gives no date; the bracket is left out rather than filled
    as_of = f" (as of {person['legal_status_as_of']})" if person["legal_status_as_of"] else ""
    return (f"Cohort: {person['cohort']}. Legal status: {person['legal_status']}{as_of}. "
            f"{person['legal_status_summary']} Source: {person['legal_status_source_url']}" + motivation_text(person))


def persona_notes(profile, attributions, keys=(), note=None, declared=True):
    """-> (notes text, {line key: (e-mail addresses removed, phone-like runs removed)}, True when a rounded count was marked).

    keys: this persona's entries of manifest.stats.pgp; note: its profile_note row; declared: False when no declared
    link of the export touches the persona. A value of several lines continues on lines indented by two spaces, so
    that no line of a bio can pass for another `Key: value` line.
    """
    lines, removed = [], {}

    def add(key, value):
        if value is None or not str(value).strip():
            return
        value = clean(str(value))
        if key in CONTACT_LINES:
            value, emails, phones = redact_contacts(value)
            if emails or phones:
                removed[key] = (emails, phones)
        lines.append(f"{key}: " + value.replace("\n", "\n  "))

    add("Display name", profile["display_name"])
    add("Bio", profile["bio"])
    rounded = False
    if profile["follower_count"] is not None:
        followers, rounded = followers_text(profile)
        add("Followers", followers)
    if profile["verified"] is not None:
        add("Verified", ("yes" if profile["verified"] else "no") + (f" ({profile['verified_type']})" if profile["verified_type"] else ""))
    add("Location", profile["location"])
    add("Website", profile["website_url"])
    add("Account kind", profile["account_kind"])
    if profile["account_created_at"]:
        source = f" (source: {profile['account_created_src']})" if profile["account_created_src"] else ""
        add("Account created", profile["account_created_at"] + source)
    add("Platform user id", profile["platform_user_id"])
    add("Avatar perceptual hash", profile["avatar_phash"])
    for key in keys:
        add("PGP key", key_line(key).partition(": ")[2])
    if profile["platform"] == "alias":
        # An alias is printed by a government page. It is never described as declared by the subject.
        if not attributions:
            raise ExportError(f"alias {profile['handle']!r} has no official_attribution link to quote")
        lines.append("Alias printed in an official record.")
        for link in attributions:
            add("Evidence", link["evidence_snippet"])
            add("Evidence URL", link["evidence_url"])
    elif profile["visibility"] == "not_collected":
        lines.append(NOT_COLLECTED)
    else:
        lines.append(f"Collection: {profile['visibility']}; {profile['source_method']}; fetched {profile['fetched_at']}")
    if note is not None:
        if note["kind"] not in NOTE_WORDING:
            raise ExportError(f"profile {profile['profile_id']}: profile_note kind {note['kind']!r} has no wording")
        wording = NO_DECLARATION if note["kind"] == "attribution" and not declared else NOTE_WORDING[note["kind"]]
        key, _, value = wording.format(note=note["note"]).partition(": ")
        add(key, value)
    return "\n".join(lines), removed, rounded


def avatar(profile, persona_id, cyber, root):
    """(bucket path, sha256, local file) for a cached avatar whose bytes match the stored hash."""
    if not profile["avatar_path"]:
        if profile["avatar_sha256"]:
            raise ExportError(f"profile {profile['profile_id']}: avatar_sha256 without avatar_path")
        return None, None, None
    if cyber:
        raise ExportError(f"profile {profile['profile_id']}: a cyber-cohort profile has a cached avatar (DATA-STANDARD section 8)")
    local = root / profile["avatar_path"]
    if not local.is_file():
        raise ExportError(f"profile {profile['profile_id']}: avatar file {profile['avatar_path']} is missing")
    digest = hashlib.sha256(local.read_bytes()).hexdigest()
    if digest != profile["avatar_sha256"]:
        raise ExportError(f"profile {profile['profile_id']}: {profile['avatar_path']} does not hash to avatar_sha256")
    extension = local.suffix.lstrip(".").lower()
    if not extension:
        raise ExportError(f"profile {profile['profile_id']}: avatar file has no extension")
    return f"{persona_id}/{digest}.{extension}", digest, local


def rationale_part(link):
    confidence = f"{link['confidence']:.2f}"
    if link["edge_type"] in DECLARED:
        field = f", field {link['evidence_field']}" if link["evidence_field"] else ""
        return f"Declared ({link['edge_type']}{field}, confidence {confidence}): {link['evidence_snippet']}"
    return f"Heuristic match, not a declaration ({link['edge_type']}, confidence {confidence}): {link['evidence_snippet']}"


def message(post, profile, persona_id):
    """One messages row, or None when the post has no usable date."""
    if post["posted_at"]:
        posted_at = ts(post["posted_at"], f"post {post['post_id']} posted_at")
        source = post["posted_at_src"] or "platform"
    elif profile["platform"] == "x" and snowflake_time(post["platform_post_id"]):
        posted_at, source = snowflake_time(post["platform_post_id"]), "snowflake"
    else:
        return None
    metadata = {"platform": profile["platform"], "platform_post_id": post["platform_post_id"],
                "source_method": post["source_method"], "fetched_at": post["fetched_at"], "posted_at_source": source}
    if post["view_count"] is not None:
        metadata["view_count"] = post["view_count"]
    if profile["platform"] in TITLE_PLATFORMS:
        metadata["text_kind"] = "title"
    if profile["pinned_post_id"] and post["platform_post_id"] == profile["pinned_post_id"]:
        metadata["is_pinned"] = True
    excerpt = clean(post["text"])
    if excerpt is not None:
        full_length = len(excerpt)
        excerpt, cut = excerpt_of(excerpt)
        if cut:
            metadata.update(truncated=True, full_length=full_length)
    return dict(id=uid("message", persona_id, post["platform_post_id"]), persona_id=persona_id, posted_at=posted_at,
                url=post["url"], excerpt=excerpt, is_pgp_signed=False, signing_key_id=None,
                metadata=dict(sorted(metadata.items())), created_at=ts(post["fetched_at"], f"post {post['post_id']} fetched_at"))


def build(conn, handle_mode, root):
    """-> (rows per file per table, avatar files to copy, skipped rows, notes, what each rule did)."""
    if handle_mode not in ("qualified", "raw"):
        raise ExportError(f"unknown handle mode {handle_mode!r}")
    if "motivation_raw_path" not in {row[1] for row in conn.execute("PRAGMA table_info(person)")}:
        raise ExportError("the database lacks migration 003 or 004; run: .venv/bin/python loop/apply_enrichment.py")
    out = {name: {table: [] for table in TABLES} for name in FILES}
    skipped, notes, avatars = [], [], []
    stats = {"actors": {"updated_at_from_created_at": 0, "motivation": {}, "public_figures_with_undeclared_accounts": {}},
             "personas": {"last_seen_set": 0, "last_seen_empty_archive_copy": {}, "last_seen_empty_not_public": 0,
                          "not_collected_declared": 0, "official_record_aliases": 0, "profile_url_from_declaration": [],
                          "handle_prefix_removed": [], "followers_marked_approximate_from_payload": [],
                          "target_list_notes": []},
             "contacts": {"placeholder": CONTACT, "lines": list(CONTACT_LINES), "personas_changed": 0, "lines_changed": 0,
                          "emails": 0, "phone_like_runs": 0, "personas": []},
             "line_endings": {"carriage_returns_replaced_in": []},
             "links": {},
             "messages": {"is_pinned": 0, "truncated": 0, "posted_at_source": {},
                          "excerpt_empty": {"total": 0, "post_text_not_stored_by_rule": {}, "no_text_in_our_database": {}},
                          "platforms_without_any_excerpt": []},
             "pgp": []}

    def skip(table, name, reason, **source):
        skipped.append(dict(table=table, file=name, reason=reason, source=source))

    def lf(where, *values):
        """Remember that a text of this row had a carriage return (clean() turns it into LF)."""
        if any(isinstance(value, str) and "\r" in value for value in values):
            stats["line_endings"]["carriage_returns_replaced_in"].append(where)

    file_of, actor_of, people, actor_rows = {}, {}, {}, {}
    for person in conn.execute("SELECT * FROM person ORDER BY slug"):
        if person["cohort"] not in CYBER_COHORTS + ("public_figure",):
            raise ExportError(f"person {person['slug']}: unknown cohort {person['cohort']!r}")
        name = FILES[person["cohort"] == "public_figure"]
        file_of[person["person_id"]], actor_of[person["person_id"]] = name, uid("actor", person["slug"])
        people[person["person_id"]] = person
        aliases = json.loads(person["aliases_json"] or "[]")
        if not isinstance(aliases, list) or not all(isinstance(a, str) for a in aliases):
            raise ExportError(f"person {person['slug']}: aliases_json is not a list of strings")
        if name == FILES[0] and not person["legal_status_as_of"]:
            notes.append(f"{person['slug']}: legal_status_as_of is empty in the source, so the summary says "
                         f"'Legal status: {person['legal_status']}.' without an 'as of' date")
        created = ts(person["created_at"], f"person {person['slug']} created_at")
        if created is None:
            raise ExportError(f"person {person['slug']}: created_at is empty")
        if person["updated_at"] is None:               # his API type declares updated_at non-null
            stats["actors"]["updated_at_from_created_at"] += 1
        lf(f"threat_actors {person['slug']}", person["display_name"], person["legal_status_summary"], person["motivation_quote"], *aliases)
        actor_rows[person["person_id"]] = dict(
            id=actor_of[person["person_id"]], name=clean(person["display_name"]), aliases=[clean(a) for a in aliases],
            summary=clean(actor_summary(person)),         # for a public figure rewritten below, once the links are known
            motivation=person["motivation"], created_at=created,
            updated_at=ts(person["updated_at"], f"person {person['slug']} updated_at") or created)
        out[name]["threat_actors"].append(actor_rows[person["person_id"]])
        basis = person["motivation_basis"] if person["motivation"] != "unknown" else "unknown"
        stats["actors"]["motivation"][basis] = stats["actors"]["motivation"].get(basis, 0) + 1

    attributions = {}
    for link in conn.execute("SELECT * FROM link WHERE edge_type='official_attribution' ORDER BY link_id"):
        attributions.setdefault(link["to_profile_id"], []).append(link)

    # personas, first pass: which profile is which persona, and under which handle
    persona_of, profiles, order, handle_of, exported = {}, {}, {}, {}, []
    for profile in conn.execute("""SELECT p.*, slug, cohort FROM profile p JOIN person USING(person_id)
                                   ORDER BY slug, platform, handle_normalized"""):
        profiles[profile["profile_id"]] = profile
        name = file_of[profile["person_id"]]
        if profile["platform"] in NOT_PERSONAS:
            skip("personas", name, "official_record_profile", profile_id=profile["profile_id"],
                 platform=profile["platform"], handle=profile["handle"])
            continue
        if profile["platform"] not in PLATFORM:
            raise ExportError(f"profile {profile['profile_id']}: platform {profile['platform']!r} has no display name")
        persona_id = uid("persona", profile["platform"], profile["handle_normalized"])
        persona_of[profile["profile_id"]], order[persona_id] = persona_id, len(order)
        shown = shown_handle(profile)
        handle_of[profile["profile_id"]] = clean(f"{profile['platform']}:{shown}" if handle_mode == "qualified" else shown)
        if shown != profile["handle"]:
            stats["personas"]["handle_prefix_removed"].append(dict(file=name, handle=handle_of[profile["profile_id"]], stored=profile["handle"]))
        exported.append(profile)

    # PGP keys: a key goes into every file that has a persona using it
    keys = {key["pgp_key_id"]: key for key in conn.execute("SELECT * FROM pgp_key ORDER BY fingerprint")}
    used, keys_of = {name: {} for name in FILES}, {}
    for row in conn.execute("""SELECT k.*, f.fingerprint FROM profile_pgp_key k JOIN pgp_key f USING(pgp_key_id)
                               ORDER BY f.fingerprint, k.profile_id"""):
        profile = profiles[row["profile_id"]]
        name, key = file_of[profile["person_id"]], keys[row["pgp_key_id"]]
        if row["profile_id"] not in persona_of:
            skip("persona_pgp_keys", name, "official_record_profile", profile_id=row["profile_id"], fingerprint=row["fingerprint"])
            continue
        what = f"pgp_key {key['pgp_key_id']}"
        fingerprint = "".join(key["fingerprint"].split()).upper()
        if not re.fullmatch("[0-9A-F]{%d}" % FINGERPRINT_HEX, fingerprint):
            raise ExportError(f"{what}: fingerprint {key['fingerprint']!r} is not {FINGERPRINT_HEX} hexadecimal digits")
        fetched = ts(key["fetched_at"], f"{what} fetched_at")
        lf(f"pgp_keys {fingerprint}", key["armored_key"])
        created, expires = key_times(clean(key["armored_key"]), fingerprint, what) if key["armored_key"] is not None else (None, None)
        used[name][key["pgp_key_id"]] = dict(id=uid("pgp", fingerprint), fingerprint=fingerprint, armored_key=clean(key["armored_key"]),
                                             created_at=fetched)
        out[name]["persona_pgp_keys"].append(dict(
            persona_id=persona_of[row["profile_id"]], pgp_key_id=uid("pgp", fingerprint), proof=row["proof"],
            proof_url=row["proof_url"], created_at=fetched))
        described = dict(file=name, persona=handle_of[row["profile_id"]], fingerprint=fingerprint, proof=row["proof"],
                         proof_url=row["proof_url"], has_armored_key=key["armored_key"] is not None,
                         profile_links_to_proof_page=bool(row["profile_link_raw_path"]), fetched_at=fetched,
                         key_created_at=created, key_expires_at=expires,
                         expired_when_fetched=None if created is None else bool(expires and expires < fetched))
        stats["pgp"].append(described)
        keys_of.setdefault(row["profile_id"], []).append(described)
    for name in FILES:
        out[name]["pgp_keys"] = sorted(used[name].values(), key=lambda k: k["fingerprint"])
        out[name]["persona_pgp_keys"].sort(key=lambda r: (order[r["persona_id"]], r["pgp_key_id"]))
    for key in keys.values():
        if not any(key["pgp_key_id"] in used[name] for name in FILES):
            skip("pgp_keys", None, "pgp_key_without_persona", pgp_key_id=key["pgp_key_id"], fingerprint=key["fingerprint"])

    # links: one row per (source persona, target persona, link_type)
    merged, declared_urls = {}, {}
    for link in conn.execute("SELECT * FROM link ORDER BY link_id"):
        source = profiles[link["from_profile_id"]]
        name = file_of[source["person_id"]]
        target = profiles.get(link["to_profile_id"])
        info = dict(link_id=link["link_id"], edge_type=link["edge_type"], from_profile_id=link["from_profile_id"],
                    to_profile_id=link["to_profile_id"])
        if target is None:
            if source["platform"] in NO_LINKS:
                skip("persona_links", name, "link_touches_official_record_or_alias", **info)
            else:
                skip("persona_links", name, "link_target_not_collected", **info, to_url=link["to_url"])
            continue
        if source["platform"] in NO_LINKS or target["platform"] in NO_LINKS:
            skip("persona_links", name, "link_touches_official_record_or_alias", **info)
            continue
        if link["from_profile_id"] == link["to_profile_id"]:
            skip("persona_links", name, "link_self_loop", **info)
            continue
        if link["edge_type"] not in LINK_TYPE:
            raise ExportError(f"link {link['link_id']}: edge_type {link['edge_type']!r} has no link_type mapping")
        if file_of[target["person_id"]] != name:
            raise ExportError(f"link {link['link_id']} joins a cyber-cohort profile and a public-figure profile; "
                              "the two files would no longer load independently")
        key = (persona_of[link["from_profile_id"]], persona_of[link["to_profile_id"]], LINK_TYPE[link["edge_type"]])
        merged.setdefault((name, key), []).append(link)
        if link["edge_type"] in DECLARED:
            declared_urls.setdefault(link["to_profile_id"], []).append(link)
    declared_personas = set()
    for (name, (source_id, target_id, link_type)), group in merged.items():
        group.sort(key=lambda l: (-l["confidence"], l["link_id"]))
        if link_type == "profile_cross_link":
            declared_personas.update((source_id, target_id))
        lf(f"persona_links {source_id} -> {target_id} ({link_type})", *(l["evidence_snippet"] for l in group))
        out[name]["persona_links"].append(dict(
            id=uid("link", source_id, target_id, link_type), source_persona_id=source_id, target_persona_id=target_id,
            link_type=link_type, rationale=clean(" | ".join(rationale_part(l) for l in group)),
            evidence_url=group[0]["evidence_url"],
            created_at=min(ts(l["created_at"], f"link {l['link_id']} created_at") for l in group)))
    aliases_by_actor = {}
    for profile in exported:
        if profile["platform"] == "alias":
            aliases_by_actor.setdefault(profile["person_id"], []).append(profile)

    def alias_endpoint(actor, term=None):
        candidates = aliases_by_actor.get(actor, [])
        if candidates:
            chosen = min(candidates, key=lambda p: (p["handle"] != term,
                         p["handle"] != people[actor]["display_name"], p["handle"]))
            return persona_of[chosen["profile_id"]]

    relation_pairs = set()
    for relation in conn.execute("SELECT * FROM actor_relation ORDER BY relation_id"):
        a, b = relation["from_person_id"], relation["to_person_id"]
        if a == b or file_of[a] != FILES[0] or file_of[b] != FILES[0]:
            raise ExportError(f"relation {relation['relation_id']} requires two distinct cyber actors")
        source, target = alias_endpoint(a), alias_endpoint(b, relation["matched_term"])
        if not source or not target:
            skip("persona_links", FILES[0], "relation_endpoint_has_no_persona",
                 relation_id=relation["relation_id"], from_person_id=a, to_person_id=b)
            continue
        if (FILES[0], (source, target, "other")) in merged or (source, target) in relation_pairs:
            raise ExportError(f"relation {relation['relation_id']} duplicates a persona link")
        relation_pairs.add((source, target))
        rationale = ("Named together in an official record; this is a connection between two different actors, "
                     "not a claim that they are the same. "
                     f'The official record for {people[a]["display_name"]} names {people[b]["display_name"]}: '
                     f'"{relation["evidence_snippet"]}"')
        out[FILES[0]]["persona_links"].append(dict(
            id=uid("relation", source, target), source_persona_id=source, target_persona_id=target,
            link_type="other", rationale=rationale, evidence_url=relation["evidence_url"],
            created_at=ts(relation["created_at"], "relation created_at")))
    for name in FILES:
        out[name]["persona_links"].sort(key=lambda r: (order[r["source_persona_id"]], order[r["target_persona_id"]], r["link_type"]))
    every = [r for name in FILES for r in out[name]["persona_links"]]
    stats["links"] = {
        "rows": len(every), "official_record_relations": len(relation_pairs),
        "distinct_source_target_type": len({(r["source_persona_id"], r["target_persona_id"], r["link_type"]) for r in every}),
        "distinct_source_target": len({(r["source_persona_id"], r["target_persona_id"]) for r in every}),
        "distinct_pairs_ignoring_direction": len({frozenset((r["source_persona_id"], r["target_persona_id"])) for r in every}),
        "self_links": sum(r["source_persona_id"] == r["target_persona_id"] for r in every)}

    # personas, second pass: the rows
    target_notes = {row["profile_id"]: row for row in conn.execute("SELECT * FROM profile_note")}
    for profile_id in target_notes:
        if profile_id not in persona_of:
            raise ExportError(f"profile_note of profile {profile_id}: that profile is not exported as a persona")
    undeclared = {}
    for profile in exported:
        name, persona_id, handle = file_of[profile["person_id"]], persona_of[profile["profile_id"]], handle_of[profile["profile_id"]]
        alias = profile["platform"] == "alias"
        path, digest, local = avatar(profile, persona_id, name == FILES[0], root)
        if path:
            avatars.append((path, local))
        fetched = ts(profile["fetched_at"], f"profile {profile['profile_id']} fetched_at")
        counted = stats["personas"]
        if alias:
            counted["official_record_aliases"] += 1
        elif profile["visibility"] == "not_collected":
            counted["not_collected_declared"] += 1
        if profile["visibility"] != "public":
            last_seen = None
            counted["last_seen_empty_not_public"] += 1
        elif from_archive(profile):
            last_seen = None
            method = profile["source_method"]
            counted["last_seen_empty_archive_copy"][method] = counted["last_seen_empty_archive_copy"].get(method, 0) + 1
        else:
            last_seen = fetched[:10]
            counted["last_seen_set"] += 1
        # a row we did not collect has only its declaration: when the stored URL is not the declared one, the declared one counts
        profile_url = None if alias else profile["canonical_url"]
        if not alias and profile["visibility"] == "not_collected" and profile["profile_id"] in declared_urls:
            links = sorted(declared_urls[profile["profile_id"]], key=lambda l: (-l["confidence"], l["link_id"]))
            if url_key(profile_url) not in {url_key(l["to_url"]) for l in links}:
                counted["profile_url_from_declaration"].append(dict(file=name, handle=handle, stored=profile_url, declared=links[0]["to_url"]))
                profile_url = links[0]["to_url"]
        declared = persona_id in declared_personas
        note = target_notes.get(profile["profile_id"])
        if not alias and not declared:
            if name == FILES[0] and (note is None or note["kind"] != "attribution"):
                raise ExportError(f"profile {profile['profile_id']} ({profile['platform']}/{profile['handle']}): a cyber-cohort account "
                                  "that no declared link of the export touches and that has no attribution note; nothing in the "
                                  "export would say why it belongs to the subject (DATA-STANDARD 9.4)")
            if name == FILES[1]:
                undeclared.setdefault(profile["person_id"], []).append(handle)
        if note is not None:
            counted["target_list_notes"].append(dict(file=name, handle=handle, kind=note["kind"]))
        text, removed, rounded = persona_notes(profile, attributions.get(profile["profile_id"], []),
                                               keys_of.get(profile["profile_id"], ()), note, declared)
        lf(f"personas.notes {handle}", profile["display_name"], profile["bio"], profile["location"], profile["website_url"],
           *(l["evidence_snippet"] for l in attributions.get(profile["profile_id"], [])))
        if rounded:
            counted["followers_marked_approximate_from_payload"].append(handle)
        if removed:
            redacted = stats["contacts"]
            redacted["personas_changed"] += 1
            redacted["lines_changed"] += len(removed)
            redacted["emails"] += sum(emails for emails, _ in removed.values())
            redacted["phone_like_runs"] += sum(phones for _, phones in removed.values())
            redacted["personas"].append(dict(file=name, handle=handle, lines={
                key: dict(emails=emails, phone_like_runs=phones) for key, (emails, phones) in removed.items()}))
        out[name]["personas"].append(dict(
            id=persona_id, actor_id=actor_of[profile["person_id"]], platform=PLATFORM[profile["platform"]], handle=handle,
            profile_url=profile_url, avatar_path=path, avatar_sha256=digest, avatar_source_url=profile["avatar_url"],
            first_seen=day(profile["account_created_at"], f"profile {profile['profile_id']} account_created_at"),
            last_seen=last_seen, notes=clean(text), created_at=fetched, updated_at=fetched))

    # a public figure with one account only has nothing linked; with several, name the ones no declaration reaches
    accounts = {}
    for profile in exported:
        accounts[profile["person_id"]] = accounts.get(profile["person_id"], 0) + 1
    for person_id, handles in undeclared.items():
        if accounts[person_id] > 1:
            actor_rows[person_id]["summary"] = clean(actor_summary(people[person_id], handles))
            stats["actors"]["public_figures_with_undeclared_accounts"][people[person_id]["slug"]] = handles

    with_text = set()
    for post in conn.execute("SELECT * FROM post ORDER BY post_id"):
        profile = profiles[post["profile_id"]]
        name = file_of[profile["person_id"]]
        info = dict(post_id=post["post_id"], platform=profile["platform"], handle=profile["handle"],
                    platform_post_id=post["platform_post_id"])
        if post["profile_id"] not in persona_of:
            skip("messages", name, "official_record_profile", **info)
            continue
        row = message(post, profile, persona_of[post["profile_id"]])
        if row is None:
            skip("messages", name, "message_posted_at_missing", **info)
            continue
        lf(f"messages.excerpt {profile['platform']}/{profile['handle']}/{post['platform_post_id']}", post["text"])
        out[name]["messages"].append(row)
        counted = stats["messages"]
        counted["is_pinned"] += bool(row["metadata"].get("is_pinned"))
        counted["truncated"] += bool(row["metadata"].get("truncated"))
        per_platform = counted["posted_at_source"].setdefault(row["metadata"]["posted_at_source"], {})
        per_platform[profile["platform"]] = per_platform.get(profile["platform"], 0) + 1
        if row["excerpt"] is None:
            by_rule = profile["cohort"] in POST_TEXT_NOT_STORED
            empty = counted["excerpt_empty"]
            group = empty["post_text_not_stored_by_rule" if by_rule else "no_text_in_our_database"]
            group[profile["platform"]] = group.get(profile["platform"], 0) + 1
            empty["total"] += 1
        else:
            with_text.add(profile["platform"])
    counted = stats["messages"]
    counted["posted_at_source"] = {source: dict(sorted(per_platform.items()))
                                   for source, per_platform in sorted(counted["posted_at_source"].items())}
    for group in ("post_text_not_stored_by_rule", "no_text_in_our_database"):
        counted["excerpt_empty"][group] = dict(sorted(counted["excerpt_empty"][group].items()))
    counted["platforms_without_any_excerpt"] = sorted(
        {platform for per_platform in counted["posted_at_source"].values() for platform in per_platform} - with_text)
    for name in FILES:
        out[name]["messages"].sort(key=lambda r: (order[r["persona_id"]], r["posted_at"], r["metadata"]["platform_post_id"]))

    for name in FILES:                                   # every key the files rely on must be unique inside the export
        for table, (key, _) in TABLES.items():
            ids = [tuple(r[k] for k in key) for r in out[name][table]]
            if len(ids) != len(set(ids)):
                raise ExportError(f"{name} {table}: two rows share a primary key")
    handles = [r["handle"] for name in FILES for r in out[name]["personas"]]
    repeats = len(handles) - len(set(handles))
    if repeats and handle_mode == "qualified":
        raise ExportError(f"{repeats} qualified handles are not unique")
    if repeats:
        notes.append(f"raw handle mode: {repeats} persona rows repeat a handle already used on another platform, so this "
                     "export does NOT load into the deployed schema (personas.handle is UNIQUE there); it loads only when "
                     "that constraint is unique (platform, handle)")
    names = [r["name"] for name in FILES for r in out[name]["threat_actors"]]
    if len(names) != len(set(names)):
        raise ExportError("two subjects share a display_name; threat_actors.name is UNIQUE")
    if stats["links"]["rows"] != stats["links"]["distinct_source_target_type"] or stats["links"]["self_links"]:
        raise ExportError("two links share (source, target, link_type), or a link points at its own persona")
    for text in (row[column] for name in FILES for table in TABLES for row in out[name][table] for column in row):
        if isinstance(text, str) and ("\r" in text or "\x00" in text):
            raise ExportError("an exported text still holds a carriage return or NUL")
    return out, avatars, skipped, notes, stats


# ----------------------------------------------------------------------------- SQL text
def literal(value):
    if value is None:
        return "NULL"
    if value is True or value is False:
        return "true" if value else "false"
    if isinstance(value, list):
        return "ARRAY[" + ", ".join(literal(v) for v in value) + "]::text[]" if value else "'{}'::text[]"
    if isinstance(value, dict):
        return literal(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))) + "::jsonb"
    return "'" + clean(str(value)).replace("'", "''") + "'"


def sql_text(name, tables, handle_mode):
    counts = ", ".join(f"{len(tables[t])} {t}" for t in TABLES)
    lines = [f"-- {name}: generated by `python -m collector export-intelosint` (handle mode: {handle_mode}).",
             f"-- {counts}.",
             "-- One transaction; every statement is an upsert on the primary key that writes only when a column other than",
             "-- updated_at differs, so loading it again writes nothing (no row version, no trigger).",
             "-- It only writes rows with our own ids. If another row already uses one of our actor names, handles or key",
             "-- fingerprints, the file stops on that unique constraint and nothing is written (see README.md).",
             f"-- To remove these rows again: {TEARDOWN[name]}. Before loading a newer export, run the teardown of this one.",
             "-- String literals are standard SQL (standard_conforming_strings = on, the Postgres and Supabase default).",
             "-- Line endings are LF and some values span lines: load the file as it is, without converting line endings.",
             "BEGIN;",
             "SET LOCAL client_encoding = 'UTF8';",
             "SET LOCAL standard_conforming_strings = on;"]
    for table, (key, columns) in TABLES.items():
        lines += ["", f"-- {table}: {len(tables[table])} rows"]
        updates = ", ".join(f"{c} = EXCLUDED.{c}" for c in columns if c not in key)
        compared = [c for c in columns if c not in key and c not in NOT_COMPARED]
        differs = f"({', '.join('t.' + c for c in compared)}) IS DISTINCT FROM ({', '.join('EXCLUDED.' + c for c in compared)})"
        head = f"INSERT INTO public.{table} AS t ({', '.join(columns)}) VALUES ("
        tail = f") ON CONFLICT ({', '.join(key)}) DO UPDATE SET {updates} WHERE {differs};"
        for row in tables[table]:
            lines.append(head + ", ".join(literal(row[c]) for c in columns) + tail)
    lines += ["", "COMMIT;", ""]
    return "\n".join(lines)


def uuid_array(ids):
    if not ids:
        return "ARRAY[]::uuid[]"
    return "ARRAY[\n" + ",\n".join(f"    '{uuid.UUID(i)}'" for i in ids) + "\n  ]::uuid[]"


def teardown_text(name, tables):
    """SQL that deletes exactly the rows `name` inserts, by id, children first, in one transaction.

    It never deletes a row this export did not write: when such a row still points at one of ours it raises, which
    rolls the transaction back, instead of relying on the target's ON DELETE actions (unknown to us; his
    documentation says CASCADE, which would silently take his rows along). The tables are locked first, as a
    statement of its own before the block: a count cannot see a row that another session has inserted but not yet
    committed, and with CASCADE / SET NULL the DELETE would then wait for that session and take the row along.
    SHARE ROW EXCLUSIVE waits for writers in flight and holds new ones back until COMMIT; readers are not blocked.
    """
    ids = {table: [row["id"] for row in tables[table]] for table in ("threat_actors", "personas", "pgp_keys",
                                                                     "persona_links", "messages")}
    pairs = tables["persona_pgp_keys"]
    counts = ", ".join(f"{len(tables[t])} {t}" for t in TABLES)
    stop = "comp426 teardown stopped and nothing was deleted: % row(s) in public.{table} that this export did not create {what}. {fix}"

    def guard(table, condition, what, fix):
        message = stop.format(table=table, what=what, fix=fix).replace("'", "''")
        return [f"  SELECT count(*) INTO n FROM public.{table} WHERE {condition};",
                f"  IF n > 0 THEN RAISE EXCEPTION '{message}', n; END IF;"]

    def delete(table, statement):
        return [f"  {statement}", "  GET DIAGNOSTICS n = ROW_COUNT;",
                f"  RAISE NOTICE 'comp426 teardown: % of {len(tables[table])} {table} rows deleted', n;"]

    move = "Delete them or point them at another row first, then run this file again."
    lines = [f"-- {TEARDOWN[name]}: removes exactly the rows that {name} of the same export inserts.",
             f"-- {counts}.",
             "-- One transaction. Rows are found by their ids only, children first: messages, persona_links,",
             "-- persona_pgp_keys, personas, pgp_keys, threat_actors. Running it twice, or without the load, deletes nothing.",
             "-- A PGP key stays when a persona or message outside this file still uses it.",
             "-- It stops, and deletes nothing, when a row that is not from this export still points at one of these rows",
             "-- (see README.md, \"Undo\"). Avatar objects in the storage bucket are listed in " + AVATAR_LIST + ".",
             "-- It first locks the tables it reads against writes (reads go on): it waits for a write that is under way,",
             "-- so that the checks below see every row, and holds new writes back until COMMIT.",
             "BEGIN;",
             f"LOCK TABLE {', '.join('public.' + table for table in LOCKED)} IN SHARE ROW EXCLUSIVE MODE;",
             "DO $comp426_teardown$",
             "DECLARE",
             f"  message_ids uuid[] := {uuid_array(ids['messages'])};",
             f"  link_ids uuid[] := {uuid_array(ids['persona_links'])};",
             "  -- persona_pgp_keys rows: the n-th persona with the n-th key",
             f"  attached_persona_ids uuid[] := {uuid_array([row['persona_id'] for row in pairs])};",
             f"  attached_key_ids uuid[] := {uuid_array([row['pgp_key_id'] for row in pairs])};",
             f"  persona_ids uuid[] := {uuid_array(ids['personas'])};",
             f"  key_ids uuid[] := {uuid_array(ids['pgp_keys'])};",
             f"  actor_ids uuid[] := {uuid_array(ids['threat_actors'])};",
             "  n bigint;",
             "BEGIN"]
    lines += delete("messages", "DELETE FROM public.messages WHERE id = ANY (message_ids);")
    lines += delete("persona_links", "DELETE FROM public.persona_links WHERE id = ANY (link_ids);")
    lines += delete("persona_pgp_keys", "DELETE FROM public.persona_pgp_keys j USING unnest(attached_persona_ids, attached_key_ids) "
                                        "AS ours (persona_id, pgp_key_id) WHERE j.persona_id = ours.persona_id AND j.pgp_key_id = ours.pgp_key_id;")
    lines += guard("messages", "persona_id = ANY (persona_ids)", "belong to personas of this file", move)
    lines += guard("persona_links", "source_persona_id = ANY (persona_ids) OR target_persona_id = ANY (persona_ids)",
                   "start or end at personas of this file", move)
    lines += guard("persona_pgp_keys", "persona_id = ANY (persona_ids)", "attach keys to personas of this file", move)
    lines += delete("personas", "DELETE FROM public.personas WHERE id = ANY (persona_ids);")
    lines += delete("pgp_keys", "DELETE FROM public.pgp_keys k WHERE k.id = ANY (key_ids) "
                                "AND NOT EXISTS (SELECT 1 FROM public.persona_pgp_keys j WHERE j.pgp_key_id = k.id) "
                                "AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.signing_key_id = k.id);")
    lines += guard("personas", "actor_id = ANY (actor_ids)", "belong to actors of this file", move)
    lines += guard("watchlist", "actor_id = ANY (actor_ids)", "follow actors of this file", "Delete them first, then run this file again.")
    lines += delete("threat_actors", "DELETE FROM public.threat_actors WHERE id = ANY (actor_ids);")
    lines += ["END", "$comp426_teardown$;", "COMMIT;", ""]
    return "\n".join(lines)


UPLOADER = """\
// Uploads the exported persona avatars into the Supabase Storage bucket "persona-avatars".
//
// UNTESTED AGAINST A LIVE PROJECT. It was written from the supabase-js documentation and only syntax-checked;
// we had no access to the deployed project. Read it before running it.
//
//   npm install @supabase/supabase-js
//   SUPABASE_URL=https://<project>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<service role key> node upload_avatars.mjs
//
// The service-role key bypasses row-level security: keep it out of git and out of the browser.
// Object paths are {persona_id}/{sha256}.{ext}, the same values the SQL files put in personas.avatar_path.
// upsert: true makes a second run overwrite the same objects with the same bytes.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const BUCKET = 'persona-avatars';
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const here = dirname(fileURLToPath(import.meta.url));

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.');
  process.exit(1);
}
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const manifest = JSON.parse(await readFile(join(here, 'manifest.json'), 'utf8'));
let failed = 0;
for (const path of manifest.avatars.paths) {
  const body = await readFile(join(here, 'avatars', path));
  const contentType = TYPES[path.split('.').pop()] ?? 'application/octet-stream';
  const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType, upsert: true });
  if (error) {
    failed += 1;
    console.error(`FAILED ${path}: ${error.message}`);
  } else {
    console.log(`ok ${path}`);
  }
}
console.log(`${manifest.avatars.paths.length - failed} uploaded, ${failed} failed`);
process.exit(failed ? 1 : 0);
"""


def plural(count, one, many=None):
    return f"{count} {one if count == 1 else many or one + 's'}"


CATALOG_QUERIES = """\
select conrelid::regclass, conname, pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace;
select indexdef from pg_indexes where schemaname = 'public';
select tgrelid::regclass, pg_get_triggerdef(oid) from pg_trigger where not tgisinternal;"""


def readme(manifest, example):
    files, stats = manifest["files"], manifest["stats"]
    load01, load02 = FILES
    down01, down02 = TEARDOWN[load01], TEARDOWN[load02]

    def table(name):
        rows = files[name]["rows"]
        return "\n".join(f"| `{t}` | {rows[t]} |" for t in TABLES)

    def total(table_name):
        return sum(files[name]["rows"][table_name] for name in FILES)

    def named(handles):
        return ", ".join(f"`{handle}`" for handle in handles)

    def per_platform(counts):
        return ", ".join(f"{PLATFORM[platform]} {count}" for platform, count in counts.items())

    reasons = {}
    for item in manifest["skipped"]:
        key = (item["table"], item["reason"])
        reasons[key] = reasons.get(key, 0) + 1
    skipped = "\n".join(f"| `{table_name}` | {count} | {SKIP_REASONS[reason]} |" for (table_name, reason), count in sorted(reasons.items()))
    skipped = skipped or "| (nothing) | 0 | |"
    notes = "\n".join(f"- {note}" for note in manifest["notes"]) or "- none"
    raw = ("\n> **This copy was exported with `--handle-mode raw` and does not load into the deployed schema.** "
           "See the notes at the end.\n" if manifest["handle_mode"] == "raw" else "")
    personas, actors, messages, contacts = stats["personas"], stats["actors"], stats["messages"], stats["contacts"]
    prefixes = sorted({prefix for group in HANDLE_PREFIX.values() for prefix in group})
    stripped = (f" A LinkedIn handle is written without the {' or '.join(f'`{prefix}`' for prefix in prefixes)} part of its URL "
                f"({plural(len(personas['handle_prefix_removed']), 'handle')}).") if personas["handle_prefix_removed"] else ""
    if manifest["handle_mode"] == "qualified":
        handles = f"""- **Handles carry a platform prefix: `<platform>:<handle>`**{example}. Your deployed table makes
  `personas.handle` unique on its own, and our subjects often use the same handle on several platforms, so the bare
  handles would not load. The prefix is our lowercase platform key; `personas.platform` holds the readable name
  (`X`, `Twitch`). To show the handle, cut everything up to the first colon. If you change the constraint to
  `unique (platform, handle)`, which is what your documentation describes, tell us: we export again with
  `--handle-mode raw` and the prefix is gone.{stripped}"""
    else:
        handles = f"""- **Handles are written exactly as the platform shows them (raw mode).** Several subjects use the same handle on more
  than one platform, so this copy only loads where the uniqueness rule is `unique (platform, handle)`.{stripped}"""

    archive = personas["last_seen_empty_archive_copy"]
    archive_list = ", ".join(f"{count} with collection method `{method}`" for method, count in sorted(archive.items()))
    archive_text = (f"{sum(archive.values())} ({archive_list})" if archive else "0")
    motivation = actors["motivation"]
    sourced = sum(count for basis, count in motivation.items() if basis != "unknown")
    wording = "\n".join(f"  - {motivation.get(basis, 0)} × `Motivation: <value>, {text}: \"<quote>\" Source: <url>`"
                        for basis, text in MOTIVATION_WORDING.items())
    sources = "\n".join(
        f"  - `{source}` ({per_platform(counts)}): "
        + POSTED_AT_SOURCES.get(source, "a date added later; `post.posted_at_src` in our database names its origin") + "."
        for source, counts in messages["posted_at_source"].items()) or "  - (no messages)"
    undated = sum(count for (table_name, reason), count in reasons.items() if reason == "message_posted_at_missing")
    figures = files[load02]["rows"]["threat_actors"]
    undeclared = actors["public_figures_with_undeclared_accounts"]
    if undeclared:
        accounts = [handle for handles_ in undeclared.values() for handle in handles_]
        figure_summary = (f"It ends with \"{ALL_DECLARED.strip()}\" when a declared link\n  reaches every account of the subject. "
                          f"For {plural(len(undeclared), 'subject')} it names instead the {plural(len(accounts), 'account')} for which we hold no declaration,\n"
                          f"  only a heuristic match or nothing: {named(accounts)}.")
    else:
        figure_summary = f"It ends with \"{ALL_DECLARED.strip()}\": a declared link reaches every account."
    by_kind = {}
    for item in personas["target_list_notes"]:
        by_kind.setdefault(item["kind"], []).append(item["handle"])
    target_notes = ""
    if by_kind.get("attribution"):
        target_notes += (f"\n- **{plural(len(by_kind['attribution']), 'account')} of the cyber cohort that no declared link reaches** ({named(by_kind['attribution'])}) "
                         "have an `Attribution:` line in their\n  notes. It says that no link in this export declares the account and quotes the note of our own target "
                         "list that\n  gives the reason. That note is ours: we saved no page for it, so treat the account as listed by us, not as proven.")
    if by_kind.get("caveat"):
        target_notes += (f"\n- **{plural(len(by_kind['caveat']), 'persona')} with a `Caveat:` line** ({named(by_kind['caveat'])}): a warning from our target list that belongs with the row, "
                         "quoted as it is written there.")
    from_declaration = personas["profile_url_from_declaration"]
    declared_url = (f" For {len(from_declaration)} of them `profile_url` is the URL as the subject's page declares it, because the URL we\n"
                    f"  had stored was a different one ({named(item['handle'] for item in from_declaration)}).") if from_declaration else ""
    rounded = personas["followers_marked_approximate_from_payload"]
    rounded_text = (f" This includes {plural(len(rounded), 'account')} whose page gave a rounded count next to the exact one "
                    "while our\n  database kept the rounded one.") if rounded else ""
    empty = messages["excerpt_empty"]
    by_rule, no_text = empty["post_text_not_stored_by_rule"], empty["no_text_in_our_database"]
    without = messages["platforms_without_any_excerpt"]
    empty_text = (f"`excerpt` is empty for {plural(empty['total'], 'message')}. "
                  f"For attributed actors and groups of the cyber cohort that is on purpose, we do\n  not store their post text "
                  f"({plural(sum(by_rule.values()), 'message')}: {per_platform(by_rule) or 'none'}). For the other {sum(no_text.values())} our database has no text "
                  f"({per_platform(no_text) or 'none'})."
                  + (f"\n  No message of {' or '.join(PLATFORM[platform] for platform in without)} has an excerpt in either file."
                     if without else ""))
    if stats["pgp"]:
        def key_text(key):
            link = ", a page this profile links to" if key["profile_links_to_proof_page"] else ""
            if key["key_created_at"] is None:
                life = "no key block, expiry unknown"
            elif key["key_expires_at"] is None:
                life = f"created `{key['key_created_at'][:10]}`, no expiry date"
            elif key["expired_when_fetched"]:
                life = (f"created `{key['key_created_at'][:10]}`, **expired `{key['key_expires_at'][:10]}`, before we fetched it** "
                        f"(`{key['fetched_at'][:10]}`)")
            else:
                life = f"created `{key['key_created_at'][:10]}`, expires `{key['key_expires_at'][:10]}`"
            return (f"  - `{key['persona']}`: fingerprint `{key['fingerprint']}`, proof `{key['proof']}`, seen at {key['proof_url']}{link}; "
                    f"{life}")
        keys = "\n".join(key_text(key) for key in stats["pgp"])
        expired = sum(bool(key["expired_when_fetched"]) for key in stats["pgp"])
        pgp = (f"- **PGP keys.** {plural(total('pgp_keys'), 'key')} and {plural(total('persona_pgp_keys'), 'row')} in `persona_pgp_keys`, "
               "each attaching a key to one persona of the\n  subject; `proof_url` is the page that shows the key or its fingerprint, and we kept a copy of that page. "
               f"`fingerprint` is {FINGERPRINT_HEX} uppercase\n  hexadecimal characters without spaces; `armored_key` is the key block "
               "exactly as we saved it, including its\n  final line break. Your tables have no column for a key's validity, so the dates below are also in a\n"
               "  `PGP key:` line of the persona's notes. They are read from the key block itself (its self-signature), which we\n"
               f"  did not verify. {plural(expired, 'key')} had already expired when we fetched it.\n" + keys
               + "\n  No message is marked as signed (`is_pgp_signed` is false everywhere): we did not verify any signature.")
    else:
        pgp = "- **PGP keys.** This export has none."
    links = stats["links"]
    endings = len(stats["line_endings"]["carriage_returns_replaced_in"])
    larger = max(FILES, key=lambda name: files[name]["bytes"])
    smaller = min(FILES, key=lambda name: files[name]["bytes"])
    return f"""# COMP 426 persona data for the intelosint app

Everything in this folder was written by `python -m collector export-intelosint` from our SQLite database. No row and
no count in this file was typed by hand, and exporting the same database again gives the same bytes.

It is made for your tables as they are deployed (the schema dump you sent us). Where the dump and
`documentation/db_schema.md` differ, we followed the dump.
{raw}
## Short version

0. Once, before the first load: run the three catalog queries under "Before you load" and send us what they return.
1. Load `{load01}`, `{load02}`, or both, in any order.
   **`{load02}` puts {figures} public figures into the table named `threat_actors`.** They are not threat
   actors, but your app will list and search them as actors next to the cyber cohort (`GET /api/actors`,
   `GET /api/search`), with motivation `unknown`; only the summary text says "Public figure (...). Not a threat
   actor". If you do not want that, load only `{load01}`: the two files do not depend on each other.
2. Upload the pictures in `avatars/` (they belong to `{load02}` only).
3. To take our rows out again, run `{down01}` and `{down02}`, then delete the objects listed in `{AVATAR_LIST}`.
4. Before you load a newer export of ours later, run the teardown files of the export you loaded before.

The load only adds our rows. It does not change or delete a row that is already in your tables, and it writes nothing
to `profiles`, `watchlist` or `auth.users`.

## What is in the folder

| File | What it is |
|---|---|
| `{load01}` | The cyber-cohort subjects (officially attributed individuals, reformed hackers who talk about their past in public, and groups) with their accounts, links, posts and PGP keys. |
| `{load02}` | The public figures (streamers, esports players, creators, ...) with their accounts, links and posts. They are **not** threat actors; they are the benchmark set for cross-platform account linking. |
| `{down01}`, `{down02}` | The undo for each load file. |
| `avatars/` | Profile pictures, already named `{{persona_id}}/{{sha256}}.{{ext}}` like `personas.avatar_path`. Public figures only. |
| `upload_avatars.mjs` | Puts `avatars/` into the `{BUCKET}` bucket. **Untested against a live project.** |
| `{AVATAR_LIST}` | The object paths of those pictures in the bucket, one per line. |
| `rows.json` | The same rows as the two load files, as JSON, per file and per table. |
| `manifest.json` | Row counts, the SHA-256 of each SQL file, what each rule below did, and every source row that was left out, with the reason. |

## Before you load

The schema dump shows columns, defaults, primary keys, single-column `UNIQUE` and foreign keys. It cannot show a
uniqueness rule over several columns, a unique index on an expression, `ON DELETE` actions or triggers. Please run
these three statements in the SQL editor, one at a time, and send us the results. They only read the catalog.

```sql
{CATALOG_QUERIES}
```

What depends on the answer:

- **`persona_links`.** Our files hold {links["rows"]} link rows. No two of them share (source, target, link type) and none links
  a persona to itself; that is all they rely on. One pair of personas can have several rows: one per direction, and a
  declared link next to a heuristic one (the rows cover {links["distinct_source_target"]} different source-target combinations, and {links["distinct_pairs_ignoring_direction"]} pairs when
  direction is ignored). Your API answers `409` "if that link exists", so the table may have a rule that the dump
  does not show. If it is stricter than (source, target, link type), the load stops on it and nothing is written.
  Tell us the rule and we change the export to fit it.
- **`ON DELETE` actions and an `updated_at` trigger.** The undo files and a second load are written so that they
  behave the same with and without them, and we tested both (see "Undo" and "What to expect"). Any other trigger on
  these tables we would need to see before we can say what it does to our rows.

The threat-actor file contains {links["official_record_relations"]} cross-actor links. Each quotes an official record
for one actor that names the other. The link does not identify a shared account or say the actors are the same.

## 1. Load the SQL

With `psql`, where `<connection string>` stands for the Postgres connection string of your Supabase project (we do not
have it):

```bash
psql "<connection string>" -v ON_ERROR_STOP=1 -f {load01}
psql "<connection string>" -v ON_ERROR_STOP=1 -f {load02}
```

Or in the Supabase SQL editor: paste the whole content of one file into a new query and run it, then do the same with
the other file. Always run a file whole, from `BEGIN;` to `COMMIT;`. `{larger}` is the larger file
({files[larger]["bytes"]} bytes, `{smaller}` has {files[smaller]["bytes"]}); if the editor refuses it, use `psql`.

Run it with a role that may write to these tables, for example the database owner. Your tables have row-level
security and we could not test which roles it lets through.

The files use LF line endings and no carriage return, and some values (notes, key blocks) span several lines. Load
them as they are: a tool that converts line endings to CRLF would put a carriage return into every such value.

What to expect:

- **A file loads completely or not at all.** Each file is one transaction.
- **The two files do not depend on each other.** Load one, or both, in either order.
- **Loading a file again writes nothing.** Every statement is `INSERT ... ON CONFLICT (primary key) DO UPDATE ...
  WHERE` a column other than `updated_at` differs, and our ids are fixed (UUIDs computed from our own keys). A row
  that already holds our values is left as it is: no new row version, and an `updated_at` trigger of yours does not
  fire for it. A row of ours that differs is overwritten: if you edit one of our rows in the app and then load again,
  your edit is replaced by our value.
- **Rows that are already in your tables are not touched.** We loaded the files on top of unrelated rows in a local
  copy of your tables and compared those rows before and after.

### If a load stops with an error

`duplicate key value violates unique constraint`, followed by `threat_actors_name_key`, `personas_handle_key` or
`pgp_keys_fingerprint_key` (your constraint names may differ; the next line of the error shows the value, for example
`Key (name)=(...) already exists`):

- **What it means.** Your table already has a row with the same actor name, the same persona handle or the same key
  fingerprint as one of ours under another id. Either it is a row of yours, or it is our own row from an older
  export whose key has changed since (see "Loading a newer export later").
- **What happened to your data.** Nothing. The whole file was rolled back; no row of it was written and no row of
  yours was changed. We tested exactly this case for each of these constraints on a local copy of your tables.
- **What to do.** If you loaded an older export of ours, run its teardown files and load again. Otherwise tell us
  which row it is: either you rename or remove your row and load again, or we leave ours out and export again. Do
  not remove `BEGIN;`/`COMMIT;` to load "the rest": other rows of the file refer to the one that was refused.

Any other error also rolls the whole file back. Please send us the message.

Keep `-v ON_ERROR_STOP=1` with `psql`. Without it the result is the same (nothing is written), but `psql` goes on
and prints one more error for every remaining statement of the file.

## 2. Upload the avatars

{manifest["avatars"]["count"]} pictures, all for personas of `{load02}`. `personas.avatar_path` already contains the
object path of each one, so the app shows them as soon as the objects exist in the `{BUCKET}` bucket.

```bash
npm install @supabase/supabase-js
SUPABASE_URL=https://<project>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<service role key> node upload_avatars.mjs
```

The script was written from the supabase-js documentation and only syntax-checked: we had no access to your project,
so read it before you run it. It uploads every file under `avatars/` to the same path in the bucket and overwrites an
object that is already there. The service-role key is not limited by row-level security; keep it out of git and out
of the browser. If you would rather upload by hand, keep the paths: one folder per persona id, the file inside it.

## Undo

```bash
psql "<connection string>" -v ON_ERROR_STOP=1 -f {down01}
psql "<connection string>" -v ON_ERROR_STOP=1 -f {down02}
```

Or paste them into the SQL editor, like the load files. Run one or both, in either order.

- Each teardown file deletes exactly the rows its load file inserts, found by their ids, in one transaction. Rows of
  yours are not deleted, whatever they contain.
- Use the teardown files from the same export that you loaded.
- A PGP key of ours stays in `pgp_keys` when a persona or message outside the file still uses it.
- **The teardown stops, and deletes nothing, when a row that is not ours still points at one of ours:** a message,
  link or key attachment on one of our personas, a persona of yours that belongs to one of our actors, or a watchlist
  entry that follows one of our actors. The error starts with `comp426 teardown stopped` and names the table and the
  number of rows. Delete those rows or point them somewhere else, then run the file again. We stop on purpose: your
  documentation describes `on delete cascade` for these references, and we do not want our undo to delete rows that
  we did not create.
- **The teardown locks the tables it works on before it looks** ({", ".join(f"`{name}`" for name in LOCKED)};
  `LOCK TABLE ... IN SHARE ROW EXCLUSIVE MODE`). It waits for a write of the app that is under way and holds new
  writes back until it has finished, which takes a moment; reading goes on. Without the lock, a row that the app
  inserts while the teardown runs would not be seen by the check above and could be deleted or detached by your
  foreign keys. The role that runs it must be allowed to lock these tables (the owner is). Run it at a quiet moment.
- Running a teardown twice, or without having loaded the file, deletes nothing.

Then remove the pictures: `{AVATAR_LIST}` lists the {manifest["avatars"]["count"]} object paths in the `{BUCKET}`
bucket. In supabase-js that is `supabase.storage.from('{BUCKET}').remove(paths)`; we did not run this against your
project either.

## Loading a newer export later

Run the teardown files of the export you loaded before, then load the new files. Keep the old teardown files for it.

Our ids are computed from our own keys: the slug of a subject, the platform and handle of an account, the two ends
and the type of a link, the post id of a message, the fingerprint of a key. A row whose key is unchanged would be
updated in place by the new load file. A row whose key has changed (a renamed account, a subject whose slug changed)
or that we no longer export (for example a heuristic link that is no longer found) is not removed by the new load
file: the old row would stay next to the new one, or the load would stop on `threat_actors_name_key` or
`personas_handle_key` against our own older row. The old teardown removes exactly what the old load wrote.

## Row counts

`{load01}`

| Table | Rows |
|---|---|
{table(load01)}

`{load02}`

| Table | Rows |
|---|---|
{table(load02)}

Avatar files: {manifest["avatars"]["count"]}.

## What we changed on the way, and why

{handles}
- **Every subject is a row in `threat_actors`,** because that is the only table a persona can belong to. For public
  figures the summary starts with "Public figure (...). Not a threat actor". {figure_summary}
- **Legal status is quoted, not paraphrased.** For the cyber cohort the summary contains the cohort, our legal status
  word (one of our own fixed words such as `indicted` or `pleaded_guilty`, taken from our target list and never
  upgraded: "indicted" is not "convicted"), our one-sentence status summary unchanged, and the source URL. There is
  no column for any of this, so it is one text.
- **`motivation` is `unknown` unless a source says it.** {sourced} of {total("threat_actors")} actors have another value. For those the
  summary ends with the sentence that says it, quoted word for word, and says who is speaking:
{wording}
  The first wording is only used when the legal status is {" or ".join(f"`{status}`" for status in ADJUDICATED)}, the second only when it is not, and the third
  only for groups. If the data does not fit, the export stops instead of writing a sentence that claims more than
  the source. Every quote was compared with the copy of the source page that we saved. The `motivation` column has
  no room for the difference between these wordings: {motivation.get("official_statement", 0)} of the {sourced} values are allegations that no court has
  decided, so a filter on that column mixes them with the others. Show the summary next to it.
- **`threat_actors.updated_at` is never empty,** because your API type declares it as always present. Where we have no
  update time ({actors["updated_at_from_created_at"]} of {total("threat_actors")} actors) it is the same as `created_at`.
- **Aliases from official records are personas on the platform `Official-record alias`** ({personas["official_record_aliases"]} rows). They have no
  profile URL. Their notes quote the passage of the government page that prints the alias, as we stored it (usually a
  sentence, sometimes a headline, a list or a cut of fixed length), with its URL. The passage is not edited, so it
  can contain the age or the place of residence that the page prints. We never searched for these names anywhere and
  we do not claim which accounts are behind them.
- **Everything that has no column of its own is in `personas.notes`** as `Key: value` lines: display name, bio,
  followers, verified badge, location, website, account kind, account creation date and where it came from, platform
  user id, avatar perceptual hash, PGP keys, and how the row was collected. A value of several lines continues on
  lines that start with two spaces, so a line that starts at the margin is always a new key. `Followers` ends with
  `(approximate)` when the figure is rounded.{rounded_text} For {personas["not_collected_declared"]} accounts the last line is
  "{NOT_COLLECTED}": the subject links to the account, so we recorded that it
  exists, and nothing else about it.{declared_url}{target_notes}
- **E-mail addresses and phone-like numbers are removed from the lines the subject wrote** ({", ".join(f"`{line}`" for line in CONTACT_LINES)})
  and replaced by `{CONTACT}` ({plural(contacts["lines_changed"], "line")} in {plural(contacts["personas_changed"], "persona")} changed: {plural(contacts["emails"], "e-mail address", "e-mail addresses")}, {plural(contacts["phone_like_runs"], "number")}).
  An address spelled like `name(at)host(dot)com` counts as an e-mail address. A phone-like number is a run of
  {PHONE_MIN_DIGITS} or more digits of any script, also when it is written with spaces, dashes, dots, brackets or a leading `+`; this
  also catches other long numbers, on purpose. Not removed: a number inside a web address (it is part of the link,
  unless the link is a phone link such as `wa.me/<number>`), and a fediverse handle written `@user@server` (it is an
  account, not a mailbox; without the leading `@` it looks like a mailbox and is removed). Nothing else in these
  lines is changed, and no other line of the notes is. Message excerpts are not changed at all.
- **`first_seen`** is the account creation date (the UTC date) when we have one. For Telegram it is the date of the
  first post (the notes say `first_post_proxy`).
- **`last_seen`** is the day we read the live profile ({personas["last_seen_set"]} personas). It is empty for the {personas["last_seen_empty_not_public"]} rows we did not
  collect (aliases and accounts we only know from a link), and also when any part of the profile came from an
  Internet Archive copy instead of the live site: {archive_text}. An archive copy does
  not show that the account was there on the day we looked. The `Collection:` line in the notes names the method.
- **Links are merged.** We store one row per piece of evidence; your table gets one row per
  (source, target, link type). `rationale` lists every piece of evidence, strongest first, separated by ` | `.
  A subject's own declaration (bio link, About panel, website footer, ...) becomes `profile_cross_link`. A match we
  computed (same handle, same display name, similar avatar) becomes `other` and its rationale starts with
  "Heuristic match, not a declaration". Direction is kept: source is the page that shows the link.
- **Messages are metadata.** `excerpt` is the post text, word for word, cut to {EXCERPT_MAX} UTF-16 code units where it is longer
  ({plural(messages["truncated"], "message")}; `metadata.truncated` and `metadata.full_length` say so). That is the length JavaScript reports for a
  string: an emoji counts as two, so a cut text is never longer in characters either. For YouTube and Twitch it is
  the video title (`metadata.text_kind = "title"`). {empty_text}
- **Where `posted_at` comes from** is in `metadata.posted_at_source` (messages per platform in brackets):
{sources}
  A post without a date from one of these sources is left out ({undated} here) and listed in `manifest.json`; we never
  estimate a date.
- **Pinned posts** have `metadata.is_pinned = true` ({plural(messages["is_pinned"], "message")}); the key is absent on all others.
{pgp}
- **Timestamps are UTC.** `metadata.platform` is our lowercase platform key.
- **Line endings are LF.** A carriage return in a source text is written as a line feed ({plural(endings, "text")} here; `manifest.json`
  names it), so the files contain none.

## What is not loaded, and why

| Table | Source rows left out | Why |
|---|---|---|
{skipped}

Each of these rows is listed in `manifest.json` under `skipped`, with its reason.

Also not in the files, because your tables have no place for it or because we do not store it:

- Government pages themselves. They are cited in the actor summary and in the alias notes, not loaded as personas.
- Contact details in the display name, bio, location and website lines (see above).
- Post text of attributed actors and groups, and any post text beyond {EXCERPT_MAX} UTF-16 code units.
- Pictures of cyber-cohort accounts. We keep only the picture's URL (`avatar_source_url`) for them.
- Following counts, post counts, banner images and the raw pages we saved as evidence.
- Anything in `profiles`, `watchlist` or Supabase Auth. Those are yours.

## Optional changes to your schema that would let us send more

None of these is needed for the files to load.

- **`personas`: `unique (platform, handle)` instead of `unique (handle)`.** Then handles need no prefix (see above).
- **Legal-status columns on `threat_actors`** (cohort, legal status, its date, its source URL, and the basis, quote
  and source of the motivation). Today they are one sentence in `summary`, which the app cannot filter or label.
- **`personas.metadata jsonb`,** like `messages.metadata`. Display name, bio, followers and the other `notes` lines
  would become fields.
- **A confidence number on `persona_links`.** Today it is inside `rationale`.
- **`watchlist`: primary key `(user_id, actor_id)`.** The deployed key is `user_id` alone, so a user can follow only
  one actor; your documentation describes the two-column key. This does not affect our files.
- **Foreign-key columns that default to a random UUID.** In the dump, `messages.persona_id`,
  `messages.signing_key_id`, `watchlist.user_id`, `watchlist.actor_id`, `persona_links.source_persona_id`,
  `persona_links.target_persona_id`, `persona_pgp_keys.pgp_key_id` and `profiles.id` have the default
  `gen_random_uuid()`. An insert that leaves one of them out gets a random id that no row has and fails its foreign
  key; we ran into this with `messages.signing_key_id`, which is meant to be empty for an unsigned message. This does
  not affect our files: they name every column.

## How this was checked

`loop/validate_intelosint.py` in our repository builds this folder, loads it into a local Postgres with a
reconstruction of your deployed tables, and compares the result with our database, rule by rule: row counts, every
column of sampled rows, the rules above, loading on top of rows that are already there, loading twice (also with an
`updated_at` trigger), the unique-constraint failures, the teardown (also while another session is writing), and
loading a newer export after an older one. The reconstruction is compared column by column with the dump. It has
**not** been run against your live Supabase project, and the dump does not show `on delete` actions, policies,
triggers or constraints over several columns, so those are assumptions until we have your answer to the catalog
queries above.

## Notes for this export

{notes}
"""


def handle_example(out):
    """A real pair of exported handles that differ only by the platform prefix, as README text."""
    seen = {}
    for name in reversed(FILES):
        for row in out[name]["personas"]:
            bare = row["handle"].partition(":")[2]
            if bare in seen and seen[bare] != row["handle"]:
                return f", for example `{seen[bare]}` and `{row['handle']}`"
            seen.setdefault(bare, row["handle"])
    return ""


def export_intelosint(conn, out_dir="dist/intelosint", handle_mode="qualified", root="."):
    """Write the export; returns the manifest. Raises ExportError before writing anything when a rule cannot be met."""
    out, avatars, skipped, notes, stats = build(conn, handle_mode, Path(root))
    texts = {name: sql_text(name, out[name], handle_mode) for name in FILES}
    undo = {name: teardown_text(name, out[name]) for name in FILES}

    def described(text):
        return {"sha256": hashlib.sha256(text.encode()).hexdigest(), "bytes": len(text.encode())}

    manifest = {
        "target": "intelosint deployed Supabase schema (db/intelosint/deployed_schema.sql)",
        "handle_mode": handle_mode,
        "uuid_namespace": str(NS),
        "load_order": list(FILES),
        "files": {name: {**described(texts[name]), "rows": {table: len(out[name][table]) for table in TABLES},
                         "teardown": TEARDOWN[name]} for name in FILES},
        "teardown": {TEARDOWN[name]: {**described(undo[name]), "removes": name} for name in FILES},
        "avatars": {"count": len(avatars), "bucket": BUCKET, "object_list": AVATAR_LIST, "paths": [path for path, _ in avatars]},
        "stats": stats,
        "skipped_counts": {},
        "skip_reasons": SKIP_REASONS,
        "notes": notes,
        "skipped": skipped,
    }
    for item in skipped:
        key = f"{item['table']}: {item['reason']}"
        manifest["skipped_counts"][key] = manifest["skipped_counts"].get(key, 0) + 1
    manifest["skipped_counts"] = dict(sorted(manifest["skipped_counts"].items()))
    guide = readme(manifest, handle_example(out))          # every text exists before the first file is written

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(out_dir / "avatars", ignore_errors=True)
    (out_dir / "avatars").mkdir()
    for path, local in avatars:
        (out_dir / "avatars" / path).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(local, out_dir / "avatars" / path)
    for name in FILES:
        (out_dir / name).write_text(texts[name], encoding="utf-8")
        (out_dir / TEARDOWN[name]).write_text(undo[name], encoding="utf-8")
    (out_dir / AVATAR_LIST).write_text("".join(f"{path}\n" for path, _ in avatars), encoding="utf-8")
    dump = dict(ensure_ascii=False, indent=1)
    (out_dir / "rows.json").write_text(json.dumps({"handle_mode": handle_mode, "files": out}, **dump) + "\n", encoding="utf-8")
    (out_dir / "manifest.json").write_text(json.dumps(manifest, **dump) + "\n", encoding="utf-8")
    (out_dir / "upload_avatars.mjs").write_text(UPLOADER, encoding="utf-8")
    (out_dir / "README.md").write_text(guide, encoding="utf-8")
    return manifest


def connect_readonly(path="data/personas.sqlite"):
    conn = sqlite3.connect(f"file:{quote(str(Path(path).resolve()))}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn
