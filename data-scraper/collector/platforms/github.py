"""Public GitHub profile and its declared social accounts."""
import json
from urllib.parse import quote

from requests import RequestException

from collector.http import PlatformBlocked
from collector.platforms.instagram import read
from collector.platforms.tiktok import fetch_profile, website_link
from collector.platforms.x import source


def collect(target, ctx):
    login = quote(target["handle"], safe="")
    url = "https://api.github.com/users/" + login
    profile, page = fetch_profile(target, ctx, url, "github_rest", "https://github.com/" + login, "api")
    if not page:
        return profile, [], []
    user = json.loads(page)
    if user.get("login", "").casefold() != target["handle"].casefold():
        return profile, [], []
    profile.update(raw_json=page, visibility="public", platform_user_id=str(user["id"]),
                   display_name=user.get("name") or user["login"], bio=user.get("bio"),
                   follower_count=user.get("followers"), following_count=user.get("following"),
                   account_created_at=user.get("created_at"), website_url=user.get("blog") or None,
                   avatar_url=user.get("avatar_url"))
    links = []
    blog = profile["website_url"]
    if blog and blog in page:
        links.extend(website_link(target, profile, blog, blog, "blog"))
    try:
        entry = ctx.fetch(url + "/social_accounts", platform="github", handle=target["handle"],
                          source_method="github_rest")
    except (PlatformBlocked, RequestException):
        return profile, [], links
    if entry["status"] == 200:
        raw = read(entry)
        for account in json.loads(raw):
            address = account.get("url")
            if address and address in raw:
                links.extend(website_link(target, source(entry), address, address, "social_accounts.url"))
    return profile, [], links
