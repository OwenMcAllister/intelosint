"""Recompute cross-platform matches from collected profile evidence."""
import re
import unicodedata
from itertools import combinations, groupby

from .db import now


def normalized_name(value):
    return " ".join(unicodedata.normalize("NFKC", value or "").casefold().split())


def matches(left, right):
    handle = left["handle_normalized"]
    if handle and handle == right["handle_normalized"]:
        yield "same_handle", "handle_normalized", 0.30

    name = normalized_name(left["display_name"])
    if name and name == normalized_name(right["display_name"]):
        yield "same_display_name", "display_name", 0.20

    hashes = [profile["avatar_phash"] or "" for profile in (left, right)]
    if all(re.fullmatch(r"[a-fA-F0-9]{16}", value) for value in hashes):
        if (int(hashes[0], 16) ^ int(hashes[1], 16)).bit_count() <= 8:
            yield "same_avatar_phash", "avatar_phash", 0.40

    url = left["website_url"]
    if url and url == right["website_url"]:
        yield "same_external_url", "website_url", 0.50


def rebuild_derived(conn):
    """Emit one directed record per symmetric match, ordered by profile id."""
    profiles = conn.execute("""SELECT * FROM profile WHERE person_id IS NOT NULL
        AND platform NOT IN ('alias', 'official_record') AND visibility='public' AND raw_blob_path IS NOT NULL AND http_status=200
        ORDER BY person_id, profile_id""")
    stamp = now()
    with conn:
        conn.execute("DELETE FROM link WHERE edge_type GLOB 'same_*'")
        for _, group in groupby(profiles, lambda p: p["person_id"]):
            for left, right in combinations(group, 2):
                if left["platform"] == right["platform"]:
                    continue
                for kind, field, confidence in matches(left, right):
                    conn.execute("""INSERT INTO link (from_profile_id, to_profile_id, to_url,
                        to_platform, to_handle_normalized, edge_type, confidence, evidence_url,
                        evidence_snippet, evidence_field, evidence_fetched_at, created_at)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""", (
                        left["profile_id"], right["profile_id"], right["canonical_url"],
                        right["platform"], right["handle_normalized"], kind, confidence,
                        left["canonical_url"], f"{left[field]} | {right[field]}", field,
                        left["fetched_at"], stamp))
