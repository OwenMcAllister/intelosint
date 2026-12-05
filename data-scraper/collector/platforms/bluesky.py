"""Public Bluesky AppView profiles and self-authored posts."""
import json
import re
from urllib.parse import quote

from requests import RequestException

from collector.http import PlatformBlocked
from collector.platforms.instagram import read
from collector.platforms.tiktok import fetch_profile, website_link
from collector.platforms.x import source

API = "https://public.api.bsky.app/xrpc/app.bsky."


def verified_domain(target, ctx, user):
    handle, did = user["handle"], user["did"]
    if not did.startswith("did:plc:") or handle.endswith(".bsky.social"):
        return []
    opts = dict(platform="bluesky", handle=handle)
    resolver = "https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle="
    try:
        forward = ctx.fetch(resolver + quote(handle), source_method="bsky_handle_resolution", **opts)
        if forward["status"] != 200 or json.loads(read(forward)).get("did") != did:
            return []
        reverse = ctx.fetch("https://plc.directory/" + quote(did, safe=":"), source_method="bsky_did_document", **opts)
    except (PlatformBlocked, RequestException):
        return []
    if reverse["status"] != 200:
        return []
    page = read(reverse)
    doc = json.loads(page)
    alias = "at://" + handle
    if doc.get("id") != did or alias not in doc.get("alsoKnownAs", []) or alias not in page:
        return []
    links = website_link(target, source(reverse), "https://" + handle, alias, "alsoKnownAs")
    return [dict(link, edge_type="platform_verified_link", confidence=.95) for link in links]


def restricted_feed(response, did):
    feed = []
    for item in response.json().get("feed", []) if response.status_code == 200 else []:
        post = item.get("post", {})
        if item.get("reason") or post.get("author", {}).get("did") != did:
            continue
        uri = post.get("uri", "")
        if re.fullmatch(re.escape("at://" + did + "/app.bsky.feed.post/") + r"[A-Za-z0-9._~-]+", uri):
            feed.append({"post": {"uri": uri, "author": {"did": did},
                                  "record": {"createdAt": post.get("record", {}).get("createdAt")}}})
    return json.dumps({"feed": feed}).encode()


def collect(target, ctx):
    handle = target["handle"]
    actor = quote(handle, safe="")
    canonical = "https://bsky.app/profile/" + actor
    profile, page = fetch_profile(target, ctx, API + "actor.getProfile?actor=" + actor,
                                  "bsky_appview", canonical, "api")
    if not page:
        return profile, [], []
    user = json.loads(page)
    if user.get("handle") != handle or user.get("did") != target.get("platform_user_id"):
        return profile, [], []
    profile.update(visibility="public", raw_json=page, platform_user_id=user["did"],
                   display_name=user.get("displayName") or handle, bio=user.get("description"),
                   follower_count=user.get("followersCount"), following_count=user.get("followsCount"),
                   post_count=user.get("postsCount"), account_created_at=user.get("createdAt"),
                   avatar_url=user.get("avatar"))
    links = verified_domain(target, ctx, user)
    try:
        feed = ctx.fetch(API + "feed.getAuthorFeed?actor=" + actor + "&filter=posts_no_replies&limit=5",
                         platform="bluesky", handle=handle, source_method="bsky_appview",
                         evidence_filter=(lambda r: restricted_feed(r, user["did"])) if ctx.restrict_posts else None)
    except (PlatformBlocked, RequestException):
        return profile, [], links
    posts = []
    for item in json.loads(read(feed)).get("feed", []) if feed["status"] == 200 else []:
        post = item["post"]
        if item.get("reason") or post["author"]["did"] != user["did"]:
            continue
        uri = post["uri"]
        posts.append(dict(platform_post_id=uri, url=canonical + "/post/" + uri.rsplit("/", 1)[1],
                          posted_at=post["record"].get("createdAt"), text=post["record"].get("text"),
                          source_method="bsky_appview", fetched_at=feed["fetched_at"]))
    return profile, posts, links
