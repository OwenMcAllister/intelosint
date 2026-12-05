"""Preserve article text and attach verbatim snippets to listed aliases."""
import gzip
import json
from pathlib import Path
import re

from requests import RequestException
from bs4 import BeautifulSoup
from collector import targets
from collector.http import PlatformBlocked
from collector.platforms.instagram import read
from collector.platforms.x import source


def article(response):
    if response.status_code != 200:
        return b""
    soup = BeautifulSoup(response.content, "html.parser")
    title = soup.title.get_text(" ", strip=True) if soup.title else ""
    if not title or any(x in title.lower() for x in ("just a moment", "access denied", "challenge", "wayback machine")):
        return b""
    # Europol embeds its release in the server data for its JavaScript app.
    state = soup.find("script", string=re.compile(r"^window\.SERVER_DATA="))
    if state:
        payload, _ = json.JSONDecoder().raw_decode(state.string.split("=", 1)[1])
        node = payload.get("NodeLoader", {}).get("node", {})
        if not node.get("body"):
            return b""
        parts = [title, node.get("subtitle"), node.get("introduction"), node["body"]]
        return "\n".join(BeautifulSoup(part, "html.parser").get_text(" ", strip=True)
                         for part in parts if part).encode()
    main = soup.select_one("main .csaf-imported") or soup.select_one("main article") or soup.select_one("article") or soup.select_one("main, #content:not(a), #parent-fieldname-text") or soup.body
    if not main:
        return b""
    for tag in main.select("script, style, nav, footer, form"):
        tag.decompose()
    # HTML nonbreaking spaces separate words in several Treasury aliases.
    text = main.get_text(" ", strip=True).replace("\xa0", " ")
    return (title + "\n" + text).encode()


def alias_excerpt(text, pattern):
    candidates = []
    # Keep initials and a.k.a. inside the attribution sentence.
    boundary = re.compile(r"(?<!\b[A-Z]\.)(?<!a\.k\.a\.)(?<=[.!?])(?:[”’]\s+|\s+)|\n+")
    start = 0
    for end in [m.end() for m in boundary.finditer(text)] + [len(text)]:
        sentence = text[start:end].strip()
        start = end
        for match in pattern.finditer(sentence):
            left = max(0, match.start() - 230) if len(sentence) > 500 else 0
            fragment = sentence[left:left + 500].strip()
            exact_quote = sentence[:match.start()].endswith(("‘", "“", '"', "'"))
            attributed = bool(re.search(r"also known|a/k/a|a\.k\.a|\baka\b|moniker", fragment, re.I))
            candidates.append(((attributed, exact_quote), fragment))
    return max(candidates, key=lambda pair: pair[0])[1] if candidates else None


def collect(target, ctx):
    people = targets.load()
    same = [p for p in people if any(t.get("url") == target["url"] and t["platform"] == "official_record"
                                     for t in p["profiles"])]
    own = next(p for p in same if target in p["profiles"])
    url = target["url"]
    routes = [(url, "official_record_html")]
    if target.get("wayback_url"):
        if target.get("fetch_via") == "wayback":
            routes.clear()
        routes.append((target["wayback_url"], "wayback_snapshot"))
    if not hasattr(ctx, "record_entries"):
        ctx.record_entries = {}
    for address, method in routes:
        if address not in ctx.record_entries:
            try:
                entry = ctx.fetch(address, platform="official_record", handle=target["handle"], ua="browser",
                                  source_method=method, evidence_filter=article)
            except PlatformBlocked as error:
                entry = error.entry
            except RequestException as error:
                ctx.record_entries[address] = error
                raise
            ctx.record_entries[address] = entry
        entry = ctx.record_entries[address]
        if isinstance(entry, RequestException):
            raise entry
        if entry["status"] != 403:
            break
    profile = dict(canonical_url=url, visibility="not_collected", raw_json="{}", **source(entry))
    raw = read(entry)
    # Older cached responses stored only the title and selected excerpts.
    data = json.loads(raw) if raw.startswith("{") else {}
    title = data.get("title") or (raw.splitlines()[0] if raw and not raw.startswith("{") else None)
    if not title or entry["status"] != 200:
        raise RequestException(f"No usable article at {address} (HTTP {entry['status']})")
    links = []
    for t in own["profiles"]:
        if t["platform"] != "alias":
            continue
        alias = t["handle"]
        # A heading may name a group or malware family without identifying an alias.
        # Prefer an explicit attribution already preserved for any alias on the record.
        pattern = re.compile(r"(?<!\w)" + re.escape(alias) + r"(?!\w)", re.I)
        sentence = next((line for line in data.get("snippets", {}).values()
                         if pattern.search(line) and re.search(r"also known as|a/k/a|\baka\b|moniker", line, re.I)),
                        data.get("snippets", {}).get(alias) if data else alias_excerpt(raw, pattern))
        if not sentence or re.search(r"\b[A-Z]\.$", sentence):
            continue
        snippet = sentence
        paths = entry["path"]
        if snippet not in raw:
            # Keep the decoded source text alongside the JSON-encoded excerpts.
            plain = Path(paths).with_suffix(".excerpts.txt.gz")
            body = "\n".join(dict.fromkeys(data["snippets"].values())).encode()
            plain.write_bytes(gzip.compress(body, mtime=0))
            paths += ";" + str(plain)
        if len(snippet) <= 500:
            links.append(dict(to_url="alias:" + alias, to_platform="alias", to_handle_normalized=targets.norm_handle("alias", alias),
                              edge_type="official_attribution", confidence=.95, evidence_url=url,
                              evidence_field="official_text", evidence_raw_path=paths, evidence_snippet=snippet,
                              evidence_fetched_at=entry["fetched_at"], created_at=entry["fetched_at"]))
    profile.update(display_name=title, raw_json=json.dumps({"title": title}), visibility="public",
                   declared_links_json=json.dumps([link["to_url"] for link in links]))
    return profile, [], links
