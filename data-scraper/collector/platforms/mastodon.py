"""Public REST metadata for listed local Mastodon accounts."""
import json
from urllib.parse import quote

from bs4 import BeautifulSoup
from requests import RequestException

from collector.http import PlatformBlocked
from collector.platforms.tiktok import fetch_profile
from collector.platforms.x import read


def collect(target, ctx):
    login, instance = target["handle"].rsplit("@", 1)
    base = f"https://{instance}"
    canonical = f"{base}/@{quote(login)}"
    api = base + "/api/v1/accounts/"
    profile, page = fetch_profile(target, ctx, api + "lookup?acct=" + quote(login),
                                  "mastodon_rest", canonical, "api")
    if not page:
        return profile, [], []
    user = json.loads(page)
    if user.get("acct", "").casefold() != login.casefold() or not str(user.get("id", "")).isdigit():
        return profile, [], []
    profile.update(display_name=user.get("display_name") or login, raw_json=page, visibility="public",
                   platform_user_id=user["id"], follower_count=user.get("followers_count"),
                   account_created_at=user.get("created_at"), avatar_url=user.get("avatar"),
                   bio=BeautifulSoup(user.get("note") or "", "html.parser").get_text(" ", strip=True))
    posts = []
    try:
        feed = ctx.fetch(api + user["id"] + "/statuses?exclude_reblogs=true&limit=5",
                         platform="mastodon", handle=target["handle"], source_method="mastodon_rest")
    except (PlatformBlocked, RequestException):
        return profile, posts, []
    if feed["status"] == 200:
        for post in json.loads(read(feed)):
            if post.get("account", {}).get("id") == user["id"] and post.get("url") and not post.get("reblog"):
                posts.append(dict(platform_post_id=post["id"], url=post["url"], posted_at=post["created_at"],
                                  source_method="mastodon_rest", fetched_at=feed["fetched_at"]))
    return profile, posts, []
