"""Public Instagram embed, with profile-bound Threads or archival biography."""
import gzip
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from bs4 import BeautifulSoup
from requests import RequestException

from collector.avatars import cache_avatar
from collector.http import PlatformBlocked
from collector.platforms.x import declared, source

HEADERS = {"Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
           "Accept-Language": "en-US,en;q=0.9", "Sec-Fetch-Dest": "document",
           "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "none"}


def read(entry):
    body = gzip.decompress(Path(entry["path"]).read_bytes())
    if body.startswith(b"\x1f\x8b"):
        body = gzip.decompress(body)
    return body.decode("utf-8", "replace")


def url_snippet(raw_url):
    """Keep a contiguous part of the declaration unchanged by JSON unescaping."""
    parts = re.split(r"\\(?:/|u002[fF])", raw_url)
    return max(parts, key=len)


def objects(value):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from objects(child)
    elif isinstance(value, list):
        for child in value:
            yield from objects(child)
    elif isinstance(value, str) and value.startswith(("{", "[")):
        try:
            nested = json.loads(value)
        except ValueError:
            return
        yield from objects(nested)


def page_objects(page):
    for script in BeautifulSoup(page, "html.parser").find_all("script"):
        try:
            text = script.string or ""
            if "s.handle(" in text:
                text = text.split("s.handle(", 1)[1]
            data, _ = json.JSONDecoder().raw_decode(text.lstrip())
        except ValueError:
            continue
        yield from objects(data)


def account(page, handle, fields):
    return next((obj for obj in page_objects(page) if str(obj.get("username")).casefold() == handle.casefold()
                 and fields.intersection(obj)), {})


def biography(fetch, handle, has_owner):
    thread_result = None
    try:
        entry = fetch(f"https://www.threads.com/@{handle}", "threads_html")
        page = read(entry)
        user = account(page, handle, {"biography", "bio_links"})
        if entry["status"] == 200 and (user.get("biography") or user.get("bio_links")):
            thread_result = user, entry, page
            if has_owner:
                return thread_result
    except (PlatformBlocked, RequestException):
        pass
    try:
        archived = archive_profile(fetch, handle)
    except (PlatformBlocked, RequestException):
        if thread_result:
            return thread_result
        raise
    return archived if archived[0] else thread_result or archived


def archive_profile(fetch, handle):
    cdx = fetch(f"https://web.archive.org/cdx/search/cdx?url=instagram.com/{handle}/&from=2025"
                "&filter=statuscode:200&fl=timestamp&collapse=timestamp:8", "wayback_snapshot")
    captures = re.findall(r"(?m)^([0-9]{14})\s*$", read(cdx))
    if cdx["status"] == 200 and captures:
        entry = fetch(f"https://web.archive.org/web/{max(captures)}id_/https://www.instagram.com/{handle}/",
                      "ig_wayback_inline_json")
        page = read(entry)
        if entry["status"] == 200:
            user = account(page, handle, {"biography", "bio_links"})
            if not user.get("biography") and not user.get("is_private"):
                soup = BeautifulSoup(page, "html.parser")
                canonical = soup.select_one('meta[property="og:url"][content]')
                description = soup.select_one('meta[name="description"][content]')
                if canonical and description:
                    address = urlsplit(canonical["content"])
                    match = re.search(r'\(@' + re.escape(handle) + r'\) on Instagram:\s*"(.*)"\s*$',
                                      description["content"], re.I | re.S)
                    if address.hostname in {"www.instagram.com", "instagram.com"} and address.path.strip("/").casefold() == handle.casefold() and match:
                        title = soup.select_one('meta[property="og:title"][content]')
                        user = {**user, "username": handle, "biography": match[1]}
                        if title and " (@" in title["content"]:
                            user["full_name"] = title["content"].split(" (@")[0]
            return user, entry, page
    return {}, None, ""


def latest_posts(page, target, entry):
    rows = []
    for node in page_objects(page):
        owner = node.get("owner") or {}
        if not isinstance(owner, dict) or str(owner.get("username")).casefold() != target["handle"].casefold():
            continue
        code = node.get("shortcode")
        if not code:
            continue
        captions = (node.get("edge_media_to_caption") or {}).get("edges") or []
        stamp = node.get("taken_at_timestamp")
        rows.append(dict(platform_post_id=node.get("id") or code, url=f"https://www.instagram.com/p/{code}/",
                         text=captions[0]["node"].get("text") if captions and target.get("store_post_text", True) else None,
                         posted_at=datetime.fromtimestamp(stamp, timezone.utc).isoformat() if stamp else None,
                         source_method="ig_embed", fetched_at=entry["fetched_at"]))
    return sorted(rows, key=lambda row: row["posted_at"] or "", reverse=True)[:5]


def restricted_embed(response, handle):
    records = []
    for node in page_objects(response.text):
        if str(node.get("username", "")).casefold() == handle.casefold():
            profile = {key: node[key] for key in ("username", "id", "full_name", "biography", "is_private",
                       "is_verified", "profile_pic_url") if key in node}
            for key in ("edge_followed_by", "edge_owner_to_timeline_media"):
                if isinstance(node.get(key), dict):
                    profile[key] = {"count": node[key].get("count")}
            records.append(profile)
        owner = node.get("owner")
        if isinstance(owner, dict) and str(owner.get("username", "")).casefold() == handle.casefold():
            code = node.get("shortcode")
            if isinstance(code, str) and re.fullmatch(r"[a-zA-Z0-9_-]+", code):
                records.append(dict(owner={"username": owner["username"]}, shortcode=code,
                                    id=node.get("id"), taken_at_timestamp=node.get("taken_at_timestamp")))
    return ("<script>" + json.dumps(records).replace("<", r"\u003c") + "</script>").encode()


def collect(target, ctx):
    handle = target["handle"]
    url = f"https://www.instagram.com/{handle}/"

    def fetch(address, method):
        return ctx.fetch(address, platform="instagram", handle=handle, source_method=method,
                         headers=HEADERS, ua="browser",
                         evidence_filter=(lambda r: restricted_embed(r, handle)) if ctx.restrict_posts else None)

    try:
        embed = fetch(url + "embed/", "ig_embed")
    except PlatformBlocked as error:
        return dict(canonical_url=url, visibility="login_walled", raw_json="{}", **source(error.entry)), [], []
    page = read(embed)
    owner = account(page, handle, {"edge_followed_by", "edge_owner_to_timeline_media"})
    profile = dict(canonical_url=url, visibility="not_found" if embed["status"] == 404 else "not_collected",
                   raw_json=json.dumps(owner), **source(embed))
    posts, links = [], []
    if owner.get("is_private"):
        profile.update(visibility="private", raw_json="{}")
        return profile, posts, links
    if owner:
        timeline = owner.get("edge_owner_to_timeline_media") or {}
        name = owner.get("full_name") or account(page, handle, {"full_name"}).get("full_name")
        profile.update(display_name=name, platform_user_id=owner.get("id"), visibility="public",
                       verified=owner.get("is_verified"), follower_count=(owner.get("edge_followed_by") or {}).get("count"),
                       follower_count_exact=1, post_count=timeline.get("count"), avatar_url=owner.get("profile_pic_url"))
        if owner.get("biography"):
            profile["bio"] = owner["biography"]
        posts = latest_posts(page, target, embed)
    try:
        image = profile.get("avatar_url")
        if image and (urlsplit(image).hostname or "").endswith((".cdninstagram.com", ".fbcdn.net")):
            profile.update(cache_avatar(ctx, "instagram", handle, image, "ig_avatar"))
    except (PlatformBlocked, RequestException):
        pass
    if ctx.cyber_cohort:
        return profile, posts, links
    try:
        bio, evidence, page = biography(fetch, handle, bool(owner))
        if bio and not bio.get("is_private") and not bio.get("text_post_app_is_private"):
            profile["bio"] = bio.get("biography") or profile.get("bio")
            if owner:
                profile["raw_blob_path"] += ";" + evidence["path"]
                profile["source_method"] += "+" + evidence["source_method"]
            if owner and not profile.get("display_name"):
                profile["display_name"] = bio.get("full_name")
            if not owner:
                profile.update(source(evidence), visibility="public", display_name=bio.get("full_name"), raw_json=json.dumps(bio))
            entities = [{"expanded_url": item.get("url")} for item in bio.get("bio_links") or []]
            links = declared({"description": {"urls": entities}}, evidence, page, target)
            for link in links:
                link["evidence_snippet"] = url_snippet(link["evidence_snippet"])
                link["evidence_field"] = "bio_links"
            links = [link for link in links if len(link["evidence_snippet"]) >= 8]
    except (PlatformBlocked, RequestException):
        pass  # The failed enrichment request is in the audit log; retain the embed.
    return profile, posts, links
