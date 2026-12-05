"""Public TikTok profile hydration data."""
import json
import re
from datetime import datetime, timezone
from urllib.parse import urlsplit

from bs4 import BeautifulSoup
from requests import RequestException

from collector.avatars import cache_avatar
from collector.http import PlatformBlocked
from collector.platforms.hubs import SOCIAL, destination_index
from collector.platforms.instagram import read, url_snippet
from collector.platforms.x import source
from collector.targets import norm_handle


def fetch_profile(target, ctx, url, method, canonical, ua, evidence_filter=None):
    profile = dict(canonical_url=canonical, visibility="not_collected", raw_json="{}")
    try:
        entry = ctx.fetch(url, platform=target["platform"], handle=target["handle"], source_method=method, ua=ua,
                          evidence_filter=evidence_filter)
    except PlatformBlocked as error:
        profile.update(source(error.entry), visibility="login_walled")
        return profile, ""
    profile.update(source(entry))
    return profile, read(entry) if entry["status"] == 200 else ""


def website_link(target, profile, url, snippet, field):
    parts = urlsplit(url)
    host = (parts.hostname or "").removeprefix("www.")
    platform = "twitch" if host == "twitch.tv" else SOCIAL.get(host, "website")
    handle = host if platform == "website" else parts.path.strip("/")
    dest = destination_index(target).get((platform, norm_handle(platform, handle)))
    if not dest or parts.scheme not in {"https", "http"} or not snippet or len(snippet) > 500:
        return []
    return [dict(to_url=url, to_handle_normalized=dest, to_platform=platform,
                 edge_type="self_declared_website_field", confidence=.85, evidence_url=profile["source_url"],
                 evidence_field=field, evidence_raw_path=profile["raw_blob_path"], evidence_snippet=snippet,
                 evidence_fetched_at=profile["fetched_at"], created_at=profile["fetched_at"])]


def avatar(target, ctx, profile, url, suffixes):
    if url and urlsplit(url).scheme == "https" and (urlsplit(url).hostname or "").endswith(suffixes):
        profile["avatar_url"] = url
        try:
            profile.update(cache_avatar(ctx, target["platform"], target["handle"], url, target["platform"] + "_avatar"))
        except (PlatformBlocked, RequestException):
            pass


def profile_excerpt(response):
    script = BeautifulSoup(response.content, "html.parser").select_one("script#__UNIVERSAL_DATA_FOR_REHYDRATION__")
    if not script or not script.string:
        return b""
    detail = json.loads(script.string).get("__DEFAULT_SCOPE__", {}).get("webapp.user-detail", {})
    info = detail.get("userInfo") or {}
    fields = ("id", "uniqueId", "nickname", "signature", "verified", "privateAccount", "createTime",
              "bioLink", "avatarLarger", "avatarMedium")
    user = info.get("user") or {}
    info = {"user": {key: user[key] for key in fields if key in user}, "stats": info.get("stats") or info.get("statsV2")}
    data = {"__DEFAULT_SCOPE__": {"webapp.user-detail": {"userInfo": info}}}
    payload = json.dumps(data, ensure_ascii=False).replace("<", r"\u003c")
    return ('<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">' + payload + '</script>').encode()


def collect(target, ctx):
    url = "https://www.tiktok.com/@" + target["handle"]
    profile, page = fetch_profile(target, ctx, url, "tiktok_html", url, "browser",
                                  profile_excerpt if ctx.restrict_posts else None)
    script = BeautifulSoup(page, "html.parser").select_one("script#__UNIVERSAL_DATA_FOR_REHYDRATION__")
    if not script or not script.string:
        return profile, [], []
    detail = json.loads(script.string).get("__DEFAULT_SCOPE__", {}).get("webapp.user-detail", {})
    info = detail.get("userInfo") or {}
    user = info.get("user") or {}
    if user.get("uniqueId", "").casefold() != target["handle"].casefold():
        return profile, [], []
    if user.get("privateAccount"):
        return dict(profile, visibility="private"), [], []
    stats = info.get("stats") or info.get("statsV2") or {}
    profile.update(raw_json=json.dumps(info, ensure_ascii=False), visibility="public", platform_user_id=user.get("id"),
                   display_name=user.get("nickname"), bio=user.get("signature"), verified=user.get("verified"),
                   follower_count=stats.get("followerCount"), following_count=stats.get("followingCount"),
                   post_count=stats.get("videoCount"), follower_count_exact=1)
    if user.get("createTime"):
        profile["account_created_at"] = datetime.fromtimestamp(int(user["createTime"]), timezone.utc).isoformat()
    links = []
    address = (user.get("bioLink") or {}).get("link")
    if address:
        profile["website_url"] = "https://" + address if address.startswith("www.") else address
        for match in re.finditer(r'"link"\s*:\s*"(?:\\.|[^"\\])*"', script.string):
            if json.loads("{" + match[0] + "}")["link"] == address:
                raw_url = match[0].split(":", 1)[1].strip()[1:-1]
                snippet = url_snippet(raw_url)
                if len(snippet) >= 8:
                    links = website_link(target, profile, profile["website_url"], snippet, "bioLink.link")
                break
    avatar(target, ctx, profile, user.get("avatarLarger") or user.get("avatarMedium"),
           (".tiktokcdn.com", ".tiktokcdn-us.com", ".tiktokcdn-eu.com", ".tiktokv.com"))
    return profile, [], links
