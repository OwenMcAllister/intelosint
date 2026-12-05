from pathlib import Path
import json
import yaml
from loop.score import norm_handle
from .db import now, upsert

LEAF_BASE = {
    "telegram": "t.me/", "x": "x.com/",
    "facebook": "www.facebook.com/", "snapchat": "www.snapchat.com/add/",
    "vk": "vk.com/", "discord": "discord.gg/", "website": "", "taplink": "",
    "bip": "channels.bip.ai/join/", "nsosyal": "nsosyal.com/",
    "linkedin": "www.linkedin.com/", "kwai": "www.kwai.com/@",
    "truth_social": "truthsocial.com/@", "gettr": "gettr.com/user/",
}


def load():
    return yaml.safe_load(Path("targets.yaml").read_text())["people"]


def seed(conn, people):
    for person in people:
        fields = {k: person.get(k) for k in ("slug", "display_name", "category", "difficulty",
                  "legal_status", "legal_status_summary", "legal_status_as_of", "legal_status_source_url")}
        fields.update(cohort=person.get("cohort", "public_figure"),
                      aliases_json=json.dumps(person.get("aliases", []), ensure_ascii=False))
        upsert(conn, "person", ["slug"], fields)
        person_id = conn.execute("SELECT person_id FROM person WHERE slug=?", (person["slug"],)).fetchone()[0]
        for target in person["profiles"]:
            if not target.get("leaf"):
                continue
            platform, handle = target["platform"], target["handle"]
            key = f"{platform}/{handle}".casefold()
            source = next(e["evidence_url"] for e in person["declared_links"] if e["to"].casefold() == key)
            upsert(conn, "profile", ["platform", "handle_normalized"], dict(
                person_id=person_id, platform=platform, handle=handle, handle_normalized=norm_handle(platform, handle),
                account_kind=target.get("account_kind", person.get("account_kind", "personal")),
                canonical_url=("alias:" + handle if platform == "alias" else "https://" + LEAF_BASE[platform] + handle), raw_json="{}", source_url=source,
                source_method="declared_only", visibility="not_collected", fetched_at=now(),
            ))
