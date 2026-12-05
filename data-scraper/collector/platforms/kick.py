"""Logged-out Kick channel metadata and declared social accounts."""
import json
import re

from .tiktok import avatar, fetch_profile, website_link


def collect(target, ctx):
    handle = target["handle"]
    url = "https://kick.com/api/v2/channels/" + handle.lower()
    profile, page = fetch_profile(target, ctx, url, "kick_api_v2", "https://kick.com/" + handle, "api")
    if not page or not page.lstrip().startswith("{"):
        return profile, [], []
    channel = json.loads(page)
    if channel.get("slug", "").casefold() != handle.casefold():
        return profile, [], []
    user = channel.get("user") or {}
    profile.update(visibility="public", raw_json=page, display_name=user.get("username"),
                   platform_user_id=user.get("id") or channel.get("user_id"), bio=user.get("bio"),
                   follower_count=channel.get("followers_count"), verified=True
                   if isinstance(channel.get("verified"), dict) else channel.get("verified"))
    links = []
    for field, base in {"instagram": "www.instagram.com/", "twitter": "x.com/", "youtube": "www.youtube.com/@",
                        "tiktok": "www.tiktok.com/@", "facebook": "www.facebook.com/", "discord": "discord.gg/"}.items():
        value = user.get(field)
        if not isinstance(value, str) or not value.strip():
            continue
        address = value if value.startswith(("https://", "http://")) else "https://" + base + value.strip().lstrip("@")
        if field == "youtube" and value.startswith(("channel/", "c/", "user/")):
            address = "https://www.youtube.com/" + value
        for match in re.finditer(r'"' + field + r'"\s*:\s*"(?:\\.|[^"\\])*"', page):
            if json.loads("{" + match[0] + "}")[field] == value:
                # Keep a contiguous fragment including the handle in escaped JSON.
                fragment = match[0]
                if r"\/" in fragment:
                    token = value.rstrip("/").rsplit("/", 1)[-1]
                    fragment = next(part for part in fragment.split(r"\/") if token in part)
                links.extend(website_link(target, profile, address, fragment, "user." + field))
                break
    avatar(target, ctx, profile, user.get("profile_pic"), (".kick.com", ".kickcdn.com"))
    return profile, [], links
