"""Public channel profiles and their own dated messages."""
import gzip
import html
import json
import os
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

from bs4 import BeautifulSoup
from collector import targets
from collector.avatars import telegram_avatar

URL = re.compile(r"""(?:https?://|(?<![@\w/])(?:[a-z0-9-]+\.)+[a-z]{2,}/)[^\s<>"']+""", re.I)
HOSTS = {"t.me": "telegram", "twitch.tv": "twitch", "linktr.ee": "linktree", "x.com": "x",
         "twitter.com": "x", "instagram.com": "instagram", "youtube.com": "youtube", "tiktok.com": "tiktok"}


def text(node, selector):
    element = node.select_one(selector)
    return element.get_text(" ", strip=True) if element else None


def source(entry):
    return gzip.decompress(Path(entry["path"]).read_bytes()).decode("utf-8", "replace")


def declarations(node, raw, entry, known, kind):
    result = {}
    if not node:
        return result
    candidates = [a["href"] for a in node.select("a[href]")]
    candidates.extend(m.group().rstrip(".,);") for m in URL.finditer(node.get_text(" ", strip=True)))
    for candidate in candidates:
        url = candidate if "://" in candidate else "https://" + candidate
        parts = urlsplit(url)
        if parts.scheme not in {"https", "http"} or not parts.hostname:
            continue
        host = parts.hostname.lower().removeprefix("www.")
        platform = HOSTS.get(host, "taplink" if (host + parts.path).lower().rstrip("/") in known.get("taplink", ()) else "website")
        handle = host if platform == "website" else host + parts.path if platform == "taplink" else parts.path.strip("/")
        handle = targets.norm_handle(platform, handle)
        if handle not in known.get(platform, ()):
            continue
        snippet = next((v for v in (html.escape(candidate, quote=True), candidate) if v in raw and len(v) <= 500), None)
        if snippet:
            result[url] = dict(to_url=url, to_handle_normalized=handle, to_platform=platform,
                edge_type=kind, confidence=0.6 if kind == "post_link" else 0.8, evidence_url=entry["url"],
                evidence_field="post" if kind == "post_link" else "description", evidence_raw_path=entry["path"],
                evidence_snippet=snippet, evidence_fetched_at=entry["fetched_at"], created_at=entry["fetched_at"])
    return result


def restricted_feed(response, handle):
    """Keep only dated message identifiers and numeric view counts for this channel."""
    soup = BeautifulSoup(response.content, "html.parser")
    messages = []
    for msg in soup.select(".tgme_widget_message[data-post]"):
        channel, _, mid = msg["data-post"].partition("/")
        date = msg.select_one(".tgme_widget_message_date time[datetime]")
        if channel.casefold() != handle.casefold() or not mid.isascii() or not mid.isdigit() or not date:
            continue
        stamp = date["datetime"]
        if not re.fullmatch(r"[0-9T:.+Z-]{10,40}", stamp):
            continue
        views = text(msg, ".tgme_widget_message_views") or ""
        if not re.fullmatch(r"[0-9]+", views):
            views = ""
        messages.append(f'<div class="tgme_widget_message" data-post="{html.escape(channel)}/{mid}">'
                        f'<a class="tgme_widget_message_date"><time datetime="{stamp}"></time></a>'
                        f'<span class="tgme_widget_message_views">{views}</span></div>')
    return "".join(messages).encode()


def collect(target, ctx):
    handle = target["handle"]
    page = "https://t.me/" + handle
    feed = "https://t.me/s/" + handle

    def fetch(url, method, **kwargs):
        if method == "tme_feed" and ctx.restrict_posts:
            kwargs["evidence_filter"] = lambda response: restricted_feed(response, handle)
        return ctx.fetch(url, platform="telegram", handle=handle, source_method=method,
                         ua="api" if method == "tg_bot_api" else "browser", **kwargs)

    known = {}
    for person in targets.load():
        for t in person["profiles"]:
            platform = t["platform"]
            known.setdefault(platform, set()).add(targets.norm_handle(platform, t["handle"]))

    entry = fetch(page, "tme_preview")
    raw = source(entry)
    soup = BeautifulSoup(raw, "html.parser")
    name = text(soup, ".tgme_page_title > span[dir=auto]")
    profile = dict(canonical_url=page, display_name=name, bio=text(soup, ".tgme_page_description") if name else None,
                   source_url=page, source_method="tme_preview", http_status=entry["status"],
                   raw_blob_path=entry["path"], fetched_at=entry["fetched_at"], raw_json=json.dumps(raw))
    feed_entry = None
    if entry["status"] == 200 and not name and target.get("kind") == "channel":
        feed_entry = fetch(feed, "tme_feed")
        if feed_entry["status"] == 200:
            feed_raw = source(feed_entry)
            feed_soup = BeautifulSoup(feed_raw, "html.parser")
            channel = text(feed_soup, ".tgme_channel_info_header_username")
            if channel and channel.lstrip("@").casefold() == handle.casefold():
                name = text(feed_soup, ".tgme_channel_info_header_title > span[dir=auto]")
                if name:
                    profile.update(display_name=name, bio=text(feed_soup, ".tgme_channel_info_description"),
                                   source_url=feed, source_method="tme_feed", raw_blob_path=feed_entry["path"],
                                   raw_json=json.dumps(feed_raw), fetched_at=feed_entry["fetched_at"])
    if name and not feed_entry:
        profile["verified"] = int(bool(soup.select_one(".tgme_page_title .verified-icon")))
    extra = text(soup, ".tgme_page_extra") or ""
    count = re.search(r"([\d][\d\s,]*)\s+subscribers", extra)
    if count:
        profile.update(follower_count=int(re.sub(r"\D", "", count[1])), follower_count_exact=1)
    token = os.environ.get("TELEGRAM_BOT_TOKEN")
    if token:
        for endpoint in ("getChat", "getChatMemberCount"):
            api = fetch(f"https://api.telegram.org/bot_TOKEN_/{endpoint}?chat_id=@{handle}", "tg_bot_api", bot_token=token)
            if api["status"] == 200:
                payload = json.loads(source(api))
                if payload.get("ok"):
                    value = payload["result"]
                    if endpoint == "getChat":
                        if value.get("type") != "channel" or str(value.get("username", "")).casefold() != handle.casefold():
                            break
                        name = value["title"]
                        profile.update(platform_user_id=str(value["id"]), display_name=value["title"],
                                       bio=value.get("description"), source_url=api["url"], source_method="tg_bot_api",
                                       raw_blob_path=api["path"], fetched_at=api["fetched_at"], raw_json=source(api))
                    else:
                        profile.update(follower_count=value, follower_count_exact=1)
    if not name:
        profile["visibility"] = "not_found" if entry["status"] == 404 else "not_collected"
        return profile, [], []
    photo = soup.select_one(".tgme_page_photo_image[src]")
    if photo:
        profile["avatar_url"] = photo["src"]
        if not ctx.restrict_posts:
            profile.update(telegram_avatar(ctx, handle, photo["src"]))
    links = declarations(soup.select_one(".tgme_page_description"), raw, entry, known, "self_declared_bio_url")
    posts = []
    counts = Counter()
    recurring = {}
    entry = feed_entry or fetch(feed, "tme_feed")
    if entry["status"] == 200:
        raw = source(entry)
        soup = BeautifulSoup(raw, "html.parser")
        links.update(declarations(soup.select_one(".tgme_channel_info_description"), raw, entry, known, "self_declared_bio_url"))
        for msg in soup.select(".tgme_widget_message[data-post]")[-20:]:
            channel, _, mid = msg["data-post"].partition("/")
            date = msg.select_one(".tgme_widget_message_date time[datetime]")
            if channel.lower() != handle.lower() or not mid.isdigit() or not date:
                continue
            body = msg.select_one(".tgme_widget_message_text")
            edges = declarations(body, raw, entry, known, "post_link")
            counts.update(edges.keys())
            recurring.update(edges)
            views = text(msg, ".tgme_widget_message_views") or ""
            posts.append(dict(view_count=int(views) if re.fullmatch(r"[0-9]+", views) else None, platform_post_id=mid, url=f"{page}/{mid}", posted_at=date["datetime"],
                              text=body.get_text(" ", strip=True) if body and target.get("store_post_text", True) else None,
                              source_method="tme_feed", fetched_at=entry["fetched_at"]))
    first = fetch(feed + "?before=2", "tme_feed")
    if first["status"] == 200:
        soup = BeautifulSoup(source(first), "html.parser")
        msg = soup.select_one(".tgme_widget_message[data-post]")
        if msg and msg["data-post"].lower() == handle.lower() + "/1":
            date = msg.select_one(".tgme_widget_message_date time[datetime]")
            if date:
                profile.update(account_created_at=date["datetime"], account_created_src="first_post_proxy")
    return profile, posts[-5:], list(links.values()) + [edge for url, edge in recurring.items() if counts[url] >= 3]
