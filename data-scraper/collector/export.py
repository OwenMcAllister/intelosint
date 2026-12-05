import json
from pathlib import Path
from jsonschema import Draft202012Validator

from .db import now
from .links import rebuild_derived



def record(properties):
    return {"type": "object", "properties": properties, "required": list(properties),
            "additionalProperties": False}


TEXT = {"type": "string"}
OPTIONAL_TEXT = {"type": ["string", "null"]}
BOOLEAN = {"type": "boolean"}
COHORT = {"cohort": TEXT, "legal_status": OPTIONAL_TEXT, "legal_status_summary": OPTIONAL_TEXT,
          "legal_status_as_of": OPTIONAL_TEXT, "legal_status_source_url": OPTIONAL_TEXT,
          "aliases": {"type": "array", "items": TEXT}}
PERSON = record({**COHORT, "id": TEXT, "name": TEXT, "category": TEXT, "difficulty": OPTIONAL_TEXT})
NODE = record({**COHORT,
    "id": TEXT, "person": TEXT, "platform": TEXT, "handle": TEXT, "display_name": OPTIONAL_TEXT,
    "url": TEXT, "avatar": {"type": ["string", "null"], "pattern": r"^data/avatars/[^/\\]+$"},
    "followers": {"type": ["integer", "null"], "minimum": 0}, "verified": {"type": ["boolean", "null"]},
    "verified_type": OPTIONAL_TEXT, "created_at": OPTIONAL_TEXT, "bio": OPTIONAL_TEXT,
    "visibility": TEXT, "account_kind": OPTIONAL_TEXT, "fetched_at": TEXT, "source_method": TEXT,
})
EDGE = record({
    "source": TEXT, "target": TEXT, "type": TEXT,
    "confidence": {"type": "number", "minimum": 0, "maximum": 1},
    "reciprocal": BOOLEAN, "heuristic": BOOLEAN, "evidence_url": TEXT, "evidence_snippet": TEXT,
})
GRAPH = Draft202012Validator(record({
    "generated_at": {"type": "string", "format": "date-time"},
    "people": {"type": "array", "items": PERSON},
    "nodes": {"type": "array", "items": NODE},
    "edges": {"type": "array", "items": EDGE},
}), format_checker=Draft202012Validator.FORMAT_CHECKER)


def export(conn):
    rebuild_derived(conn)
    people = [dict(row) for row in conn.execute(
        """SELECT slug AS id, display_name AS name, category, difficulty, cohort, legal_status,
           legal_status_summary, legal_status_as_of, legal_status_source_url, aliases_json FROM person ORDER BY slug"""
    )]
    for person in people:
        person["aliases"] = json.loads(person.pop("aliases_json") or "[]")
    metadata = {p["id"]: {key: p[key] for key in COHORT} for p in people}
    nodes = [dict(row) for row in conn.execute("""
        SELECT platform||':'||handle_normalized AS id, slug AS person, platform, handle,
               p.display_name, canonical_url AS url, avatar_path AS avatar, follower_count AS followers,
               verified, verified_type, account_created_at AS created_at, bio, visibility,
               account_kind, fetched_at, source_method
        FROM profile p JOIN person USING(person_id) ORDER BY id
    """)]
    for node in nodes:
        node.update(metadata[node["person"]])
        if node["verified"] is not None:
            node["verified"] = bool(node["verified"])
    edges = [dict(row) for row in conn.execute("""
        SELECT p.platform||':'||p.handle_normalized AS source,
               coalesce(l.to_platform||':'||l.to_handle_normalized,l.to_url) AS target,
               edge_type AS type, confidence, evidence_url, evidence_snippet,
               l.link_id IN (SELECT ab_link_id FROM link_bidirectional UNION SELECT ba_link_id FROM link_bidirectional) AS reciprocal
        FROM link l JOIN profile p ON p.profile_id=l.from_profile_id ORDER BY source,target,type
    """)]
    for edge in edges:
        edge["reciprocal"] = bool(edge["reciprocal"])
        edge["heuristic"] = edge["type"].startswith("same_")
    graph = dict(generated_at=now(), people=people, nodes=nodes, edges=edges)
    GRAPH.validate(graph)
    path = Path("export/graph.json")
    path.parent.mkdir(exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(graph,
                              ensure_ascii=False, indent=2) + "\n")
    tmp.replace(path)
