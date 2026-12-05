"""Public Twitch channel metadata and links published in social fields and panels."""
import gzip
import json
import os
import re
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from bs4 import BeautifulSoup
from collector import targets
from collector.avatars import cache_avatar

GQL = "https://gql.twitch.tv/gql"
FIELDS = """id login displayName description createdAt profileImageURL(width:300) bannerImageURL
 roles{isPartner isAffiliate} followers{totalCount}
 videos(first:5,sort:TIME){edges{node{id title publishedAt viewCount}}}
 panels{ ... on DefaultPanel { linkURL description } }"""
HOSTS = {"twitter.com": "x", "x.com": "x", "instagram.com": "instagram", "youtube.com": "youtube",
         "tiktok.com": "tiktok", "t.me": "telegram", "facebook.com": "facebook", "vk.com": "vk",
         "linktr.ee": "linktree", "discord.gg": "discord", "kick.com": "kick"}


def raw(entry):
    return gzip.decompress(Path(entry["path"]).read_bytes()).decode("utf-8", "replace")


def batch(ctx):
    if not hasattr(ctx, "twitch_batch"):
        handles = [t["handle"] for t in ctx.selected_targets if t["platform"] == "twitch"]
        # Twitch caps each operation at 15 root aliases. Send the operations together.
        groups = [handles[i:i + 15] for i in range(0, len(handles), 15)]
        operations = [{"query": "{" + " ".join(
            f'u{i}:user(login:{json.dumps(h)}){{{FIELDS}}}' for i, h in enumerate(group)) + "}"}
            for group in groups]
        entry = ctx.fetch(GQL, method="POST", body=operations if len(groups) > 1 else operations[0],
                          platform="twitch", handle="channels", source_method="twitch_gql_public",
                          headers={"Client-Id": "kimne78kx3ncx6brgo4mv6wki5h1ko"})
        result = json.loads(raw(entry)) if entry["status"] == 200 else {}
        responses = result if isinstance(result, list) else [result]
        users = {}
        for group, response in zip(groups, responses, strict=True):
            if not response.get("data"):
                raise ValueError("Twitch returned no data for a channel batch")
            users.update({h: response["data"].get(f"u{i}") or {} for i, h in enumerate(group)})
        ctx.twitch_batch = entry, users
    return ctx.twitch_batch


def page_data(entry):
    entity = {}
    videos = []
    for script in BeautifulSoup(raw(entry), "html.parser").select('script[type="application/ld+json"]'):
        try:
            block = json.loads(script.get_text())
        except ValueError:
            continue
        nodes = block.get("@graph", [block]) if isinstance(block, dict) else block
        for node in nodes:
            if node.get("@type") == "ProfilePage":
                entity = node.get("mainEntity") or {}
            elif node.get("@type") == "ItemList":
                videos.extend(v for v in node.get("itemListElement", []) if v.get("@type") == "VideoObject")
    return entity, videos


def declared(candidates, entry, field, known):
    evidence = raw(entry)
    for url in dict.fromkeys(candidates):
        if not url or len(url) > 500 or url not in evidence:
            continue
        parts = urlsplit(url)
        host = (parts.hostname or "").removeprefix("www.")
        platform = HOSTS.get(host, "website")
        handle = targets.norm_handle(platform, host if platform == "website" else parts.path.strip("/"))
        dest = known.get((platform, handle))
        if dest and parts.scheme in {"http", "https"}:
            yield dict(to_url=url, to_handle_normalized=dest, to_platform=platform, edge_type="about_panel",
                       confidence=0.85, evidence_url=entry["url"], evidence_field=field, evidence_raw_path=entry["path"],
                       evidence_snippet=url, evidence_fetched_at=entry["fetched_at"], created_at=entry["fetched_at"])


def collect(target, ctx):
    handle = target["handle"]
    url = "https://www.twitch.tv/" + handle.lower()
    page = ctx.fetch(url, platform="twitch", handle=handle, source_method="twitch_jsonld", ua="browser")
    entity, page_videos = page_data(page)
    api, users = batch(ctx)
    user = users[handle]
    primary = api if user else page
    image = user.get("profileImageURL") or entity.get("image")
    if isinstance(image, dict):
        image = image.get("url")
    roles = user.get("roles") or {}
    followers = (user.get("followers") or {}).get("totalCount")
    stats = entity.get("interactionStatistic", [])
    for stat in stats if isinstance(stats, list) else [stats]:
        if followers is None and "FollowAction" in str(stat.get("interactionType")):
            followers = stat.get("userInteractionCount")
    profile = dict(canonical_url=url, display_name=user.get("displayName") or entity.get("name"),
                   bio=user.get("description") or entity.get("description"), avatar_url=image,
                   follower_count=followers, follower_count_exact=1 if followers is not None else None,
                   platform_user_id=user.get("id"), banner_url=user.get("bannerImageURL"),
                   account_created_at=user.get("createdAt"), account_created_src="api" if user.get("createdAt") else None,
                   source_method=primary["source_method"], raw_blob_path=primary["path"], source_url=primary["url"],
                   fetched_at=primary["fetched_at"], http_status=primary["status"], raw_json=json.dumps(user or entity),
                   visibility="public" if user or entity else "not_collected")
    if roles.get("isPartner") is not None:
        profile.update(verified=int(roles["isPartner"]), verified_type="partner" if roles["isPartner"] else
                       "affiliate" if roles.get("isAffiliate") else "none")
    known = {}
    for person in targets.load():
        if not any(t["platform"] == "twitch" and t["handle"] == handle for t in person["profiles"]):
            continue
        for t in person["profiles"]:
            platform = t["platform"]
            for alias in [t["handle"], *t.get("aliases", []), t.get("platform_user_id")]:
                if alias:
                    known[platform, targets.norm_handle(platform, str(alias))] = targets.norm_handle(platform, t["handle"])
    links = list(declared(entity.get("sameAs") or [], page, "sameAs", known))
    urls = []
    for panel in user.get("panels") or []:
        urls.append(panel.get("linkURL"))
        urls.extend(re.findall(r'https?://[^\s<>()\[\]"]+', panel.get("description") or ""))
    links.extend(declared(urls, api, "panel", known))
    posts = []
    for edge in (user.get("videos") or {}).get("edges") or []:
        video = edge["node"]
        posts.append(dict(platform_post_id=video["id"], url="https://www.twitch.tv/videos/" + video["id"],
                          posted_at=video.get("publishedAt"), view_count=video.get("viewCount"),
                          text=video.get("title") if target.get("store_post_text", True) else None,
                          raw_json=json.dumps(video), source_method=api["source_method"], fetched_at=api["fetched_at"]))
    if not posts:
        for video in page_videos:
            match = re.fullmatch(r"https://www\.twitch\.tv/videos/([0-9]+)", video.get("url") or "")
            if match:
                posts.append(dict(platform_post_id=match[1], url=video["url"], posted_at=video.get("uploadDate"),
                                  view_count=(video.get("interactionStatistic") or {}).get("userInteractionCount"),
                                  text=video.get("name") if target.get("store_post_text", True) else None,
                                  raw_json=json.dumps(video), source_method=page["source_method"],
                                  fetched_at=page["fetched_at"]))
                if len(posts) == 5:
                    break
    if os.getenv("TWITCH_CLIENT_ID") and os.getenv("TWITCH_CLIENT_SECRET"):
        posts = helix(ctx, target, profile)
    if profile["avatar_url"] and (urlsplit(profile["avatar_url"]).hostname or "").endswith(".jtvnw.net"):
        profile.update(cache_avatar(ctx, "twitch", handle, profile["avatar_url"], "twitch_avatar"))
    return profile, posts, links


def helix(ctx, target, profile):
    handle = target["handle"]
    client = os.environ["TWITCH_CLIENT_ID"]
    if not hasattr(ctx, "twitch_token"):
        ctx.twitch_token = ctx.fetch("https://id.twitch.tv/oauth2/token", method="POST", handle=handle,
            platform="twitch", source_method="twitch_helix", oauth_form=dict(client_id=client,
            client_secret=os.environ["TWITCH_CLIENT_SECRET"], grant_type="client_credentials"))

    def get(route, **params):
        entry = ctx.fetch("https://api.twitch.tv/helix/" + route + "?" + urlencode(params),
                          handle=handle, platform="twitch", source_method="twitch_helix",
                          headers={"Authorization": "Bearer " + ctx.twitch_token, "Client-Id": client})
        return entry, json.loads(raw(entry)) if entry["status"] == 200 else {}

    entry, data = get("users", login=handle)
    if not data.get("data"):
        return []
    user = data["data"][0]
    uid = user["id"]
    profile.update(platform_user_id=uid, display_name=user["display_name"], bio=user["description"],
                   verified=int(user["broadcaster_type"] == "partner"), verified_type=user["broadcaster_type"] or "none",
                   account_created_at=user["created_at"], account_created_src="api", avatar_url=user["profile_image_url"],
                   raw_json=raw(entry), raw_blob_path=entry["path"], source_method="twitch_helix", source_url=entry["url"],
                   fetched_at=entry["fetched_at"], http_status=200, visibility="public")
    get("channels", broadcaster_id=uid)
    _, followers = get("channels/followers", broadcaster_id=uid, first=1)
    if "total" in followers:
        profile.update(follower_count=followers["total"], follower_count_exact=1)
    entry, videos = get("videos", user_id=uid, first=5)
    return [dict(platform_post_id=v["id"], url=v["url"], posted_at=v["published_at"], view_count=v["view_count"],
                 text=v["title"] if target.get("store_post_text", True) else None, raw_json=json.dumps(v),
                 source_method="twitch_helix", fetched_at=entry["fetched_at"]) for v in videos.get("data", [])]
