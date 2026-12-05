"""Reconcile literal mentions between cyber subjects in cached official records."""
import gzip
import html
import json
import re
import sys
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from collector.db import connect, now


def terms(person):
    name = re.sub(r"\s*\([^()]*\)$", "", person["display_name"])
    names = {name, *json.loads(person["aliases_json"] or "[]")}
    return [(term, re.compile(r"(?<![^\W_])" + re.escape(term) + r"(?![^\W_])"))
            for term in sorted(names, key=lambda x: (-len(x), x)) if len(term) >= 5]


def snippet(text, match):
    left, right = 0, len(text)
    for boundary in re.finditer(r"""[.!?]["'”’)]*\s+""", text):
        prefix = text[:boundary.start() + 1]
        if re.search(r"\b(?:[A-Z]|Jr|Sr|Dr|Mr|Mrs|Ms|St|No|Inc|Ltd|Corp|Co)\.$", prefix):
            continue
        if boundary.end() <= match.start():
            left = boundary.end()
        elif boundary.start() >= match.end() - 1:
            right = boundary.end()
            break
    sentence = text[left:right].rstrip()
    if len(sentence) <= 400:
        return sentence
    # Prefer the clause containing the match, then as many whole words as fit.
    # A semicolon often separates defendants in a list. A comma inside such
    # an item can introduce an appositive and belongs to the same clause.
    separator = r";\s+" if ";" in sentence else r",\s+(?!(?:Inc|Ltd|Jr|Sr)\.)|\s+[—–]\s+"
    lo, hi = left, left + len(sentence)
    for delimiter in re.finditer(separator, sentence):
        if left + delimiter.end() <= match.start():
            lo = left + delimiter.end()
        elif left + delimiter.start() >= match.end():
            hi = left + delimiter.start()
            break
    words = list(re.finditer(r"\S+", text[lo:hi]))
    a = next(i for i, w in enumerate(words) if lo + w.end() > match.start())
    b = next(i for i, w in enumerate(words) if lo + w.end() >= match.end())
    while True:
        candidates = [(a - 1, b)] if a else []
        if b + 1 < len(words):
            candidates.append((a, b + 1))
        choices = [(i, j) for i, j in candidates if words[j].end() - words[i].start() <= 398]
        if not choices:
            break
        a, b = min(choices, key=lambda p: abs((match.start() - lo - words[p[0]].start())
                                              - (lo + words[p[1]].end() - match.end())))
    first, last = lo + words[a].start(), lo + words[b].end()
    return ("…" if first > left else "") + text[first:last] + ("…" if last < left + len(sentence) else "")


def reconcile(db):
    db.execute("BEGIN IMMEDIATE")
    people = {p["person_id"]: p for p in db.execute("""
        SELECT * FROM person WHERE cohort IN ('cyber_attributed','cyber_group','cyber_reformed')
        ORDER BY display_name, person_id""")}
    patterns = {key: terms(p) for key, p in people.items()}
    existing = {tuple(row) for row in db.execute("SELECT from_person_id,to_person_id,record_profile_id FROM actor_relation")}
    for record in db.execute("SELECT * FROM profile WHERE platform='official_record' AND raw_blob_path IS NOT NULL ORDER BY profile_id"):
        source, path = record["person_id"], record["raw_blob_path"]
        if source not in people:
            continue
        with gzip.open(path, 'rt', encoding='utf-8') as f:
            text = " ".join(html.unescape(re.sub(r"<[^>]*>", "", f.read())).split())
        for target, names in patterns.items():
            if target == source:
                continue
            for term, pattern in names:
                match = pattern.search(text)
                if match is None:
                    continue
                key = (source, target, record["profile_id"])
                existing.discard(key)
                db.execute("""INSERT INTO actor_relation(from_person_id,to_person_id,record_profile_id,
                    matched_term,evidence_url,evidence_snippet,evidence_raw_path,created_at)
                    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(from_person_id,to_person_id,record_profile_id)
                    DO UPDATE SET matched_term=excluded.matched_term, evidence_url=excluded.evidence_url,
                    evidence_snippet=excluded.evidence_snippet, evidence_raw_path=excluded.evidence_raw_path
                    WHERE (matched_term,evidence_url,evidence_snippet,evidence_raw_path) <>
                          (excluded.matched_term,excluded.evidence_url,excluded.evidence_snippet,excluded.evidence_raw_path)""",
                           (*key, term, record["canonical_url"], snippet(text, match), path, now()))
                break
    db.executemany("DELETE FROM actor_relation WHERE from_person_id=? AND to_person_id=? AND record_profile_id=?", sorted(existing))
    db.commit()
    print("Source\tNamed actor\tMatched term\tRecord")
    for row in db.execute("""SELECT a.display_name,b.display_name,r.matched_term,r.evidence_url FROM actor_relation r
        JOIN person a ON a.person_id=r.from_person_id JOIN person b ON b.person_id=r.to_person_id ORDER BY 1,2,4"""):
        print(*row, sep="\t")


if __name__ == "__main__":
    with closing(connect()) as conn:
        reconcile(conn)
