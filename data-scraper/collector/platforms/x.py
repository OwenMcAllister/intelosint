"""X logged-out profile page and guest UserByScreenName response."""
import gzip
import json
import re
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from bs4 import BeautifulSoup
from collector import targets
from collector.avatars import cache_avatar
from collector.http import PlatformBlocked

ENDPOINT = "https://api.x.com/graphql/G3KGOASz96M-Qu0nwmGXNg/UserByScreenName"
# Published logged-out web client constant from the verified route.
BEARER = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA"
FEATURES = {"hidden_profile_subscriptions_enabled": True, "responsive_web_graphql_exclude_directive_enabled": True,
            "verified_phone_label_enabled": False, "highlights_tweets_tab_ui_enabled": True,
            "creator_subscriptions_tweet_preview_api_enabled": True,
            "responsive_web_graphql_skip_user_profile_image_extensions_enabled": False,
            "responsive_web_graphql_timeline_navigation_enabled": True}


def source(entry):
    return dict(source_method=entry["source_method"], raw_blob_path=entry["path"], source_url=entry["url"],
                http_status=entry["status"], fetched_at=entry["fetched_at"])


def read(entry):
    return gzip.decompress(Path(entry["path"]).read_bytes()).decode("utf-8", "replace")


def declared(entities, entry, evidence, target):
    person = next(p for p in targets.load() if target in p["profiles"])
    links = []
    for field, kind, confidence in [("url", "self_declared_website_field", .85),
                                     ("description", "self_declared_bio_url", .80)]:
        for entity in entities.get(field, {}).get("urls", []):
            url = entity.get("expanded_url")
            if not url or urlsplit(url).scheme not in {"https", "http"}:
                continue
            fragment = url if url in evidence else url.replace("/", r"\/")
            if fragment not in evidence or len(fragment) > 500:
                continue
            parts = urlsplit(url)
            host = (parts.hostname or "").removeprefix("www.")
            platform = {"t.me": "telegram", "links.varlamov.ru": "taplink", "instagram.com": "instagram",
                        "twitter.com": "x", "x.com": "x", "linktr.ee": "linktree", "youtube.com": "youtube",
                        "twitch.tv": "twitch"}.get(host, "website")
            value = host if platform == "website" else host + parts.path if platform == "taplink" else parts.path.strip("/")
            handle = targets.norm_handle(platform, value)
            if any(t["platform"] == platform and targets.norm_handle(platform, t["handle"]) == handle
                   for t in person["profiles"]):
                links.append(dict(to_url=url, to_handle_normalized=handle, to_platform=platform, edge_type=kind,
                                  confidence=confidence, evidence_url=entry["url"], evidence_field=field,
                                  evidence_snippet=fragment, evidence_raw_path=entry["path"],
                                  evidence_fetched_at=entry["fetched_at"], created_at=entry["fetched_at"]))
    return links


def profile_excerpt(response, handle):
    soup = BeautifulSoup(response.content, "html.parser")
    tags = [str(tag) for tag in soup.select('meta[property="og:title"], meta[property="og:description"], meta[property="og:image"]')]
    path = re.compile(r"/" + re.escape(handle) + r"/status/[0-9]+/?", re.I)
    tags.extend(f'<a href="{a["href"]}"></a>' for a in soup.select("a[href]") if path.fullmatch(a["href"]))
    return "\n".join(tags).encode()


def collect(target, ctx):
    handle = target["handle"]
    url = "https://x.com/" + handle
    opts = dict(platform="x", handle=handle, ua="browser")
    try:
        page = ctx.fetch(url, source_method="x_ssr_html", **opts,
                         evidence_filter=(lambda r: profile_excerpt(r, handle)) if ctx.restrict_posts else None)
    except PlatformBlocked as exc:
        return dict(canonical_url=url, visibility="login_walled", raw_json="{}", **source(exc.entry)), [], []
    soup = BeautifulSoup(read(page), "html.parser")
    meta = {tag.get("property") or tag.get("name"): tag["content"] for tag in soup.select("meta[content]")}
    title = meta.get("og:title", "")
    match = re.match(r"(.+) \(@"+re.escape(handle)+r"\)", title, re.I)
    profile = dict(canonical_url=url, raw_json=json.dumps(meta), **source(page),
                   visibility="public" if match else "not_collected")
    if page["status"] == 404 or "User Profile Not Found" in title:
        profile["visibility"] = "not_found"
    if page["status"] != 200:
        return profile, [], []
    if match:
        profile.update(display_name=match[1], bio=meta.get("og:description"), avatar_url=meta.get("og:image"))
    ids = set()
    for a in soup.select("a[href]"):
        status = re.fullmatch(r"/"+re.escape(handle)+r"/status/(\d+)/?", urlsplit(a["href"]).path, re.I)
        if status:
            ids.add(status[1])
    posts = [dict(platform_post_id=i, url=f"{url}/status/{i}", source_method="x_ssr_html",
                  fetched_at=page["fetched_at"]) for i in sorted(ids, key=int, reverse=True)[:5]]
    if posts:
        profile.update(latest_post_id=posts[0]["platform_post_id"], latest_post_url=posts[0]["url"])
    params = dict(variables={"screen_name": handle, "withSafetyModeUserFields": True}, features=FEATURES,
                  fieldToggles={"withAuxiliaryUserLabels": False})
    api_url = ENDPOINT + "?" + urlencode({k: json.dumps(v, separators=(",", ":")) for k, v in params.items()})
    token = next((c.value for c in ctx.session.cookies if c.name == "gt" and c.domain.lstrip(".") == "x.com"), None)
    if not token and (api_url, "GET", None) not in ctx.cache:
        return profile, posts, []
    try:
        api = ctx.fetch(api_url, source_method="x_guest_graphql", headers={"Authorization": "Bearer " + BEARER,
                        "Accept-Language": "en", **({"x-guest-token": token} if token else {})}, **opts)
    except PlatformBlocked:
        if not match:
            profile["visibility"] = "login_walled"
        return profile, posts, []
    evidence = read(api)
    if api["status"] != 200:
        return profile, posts, []
    try:
        user = json.loads(evidence)["data"]["user"]["result"]
    except (ValueError, KeyError, TypeError):
        return profile, posts, []
    legacy = user.get("legacy") or {}
    if legacy.get("screen_name", "").lower() != handle.lower():
        return profile, posts, []
    entities = legacy.get("entities") or {}
    pinned = (legacy.get("pinned_tweet_ids_str") or [None])[0]
    image = legacy.get("profile_image_url_https")
    badge = user.get("is_blue_verified") or legacy.get("verified")
    profile.update(source(api))
    profile.update(visibility="private" if legacy.get("protected") else "public", raw_json=json.dumps(user),
                   platform_user_id=user.get("rest_id"), display_name=legacy.get("name"), bio=legacy.get("description"),
                   location=legacy.get("location"), verified=int(bool(badge)), verified_type=legacy.get("verified_type")
                   or ("blue" if user.get("is_blue_verified") else "none"), pinned_post_id=pinned,
                   pinned_post_url=f"{url}/status/{pinned}" if pinned else None, following_count=legacy.get("friends_count"),
                   follower_count=legacy.get("followers_count"), follower_count_exact=1, post_count=legacy.get("statuses_count"),
                   avatar_url=image, banner_url=legacy.get("profile_banner_url"),
                   website_url=(entities.get("url", {}).get("urls") or [{}])[0].get("expanded_url"))
    if legacy.get("created_at"):
        profile.update(account_created_at=parsedate_to_datetime(legacy["created_at"]).isoformat(), account_created_src="api")
    links = declared(entities, api, evidence, target)
    # A profile's location field can itself be a declared website.
    location = (legacy.get("location") or "").strip()
    if re.fullmatch(r"(?:https?://|www\.)[a-z0-9.-]+/?", location, re.I) and location in evidence:
        site = location if "://" in location else "https://" + location
        domain = (urlsplit(site).hostname or "").removeprefix("www.")
        person = next(p for p in targets.load() if target in p["profiles"])
        if any(t["platform"] == "website" and t["handle"] == domain for t in person["profiles"]):
            links.append(dict(to_url=site, to_platform="website", to_handle_normalized=domain,
                              edge_type="self_declared_bio_url", confidence=.8, evidence_url=api["url"],
                              evidence_field="location", evidence_raw_path=api["path"], evidence_snippet=location,
                              evidence_fetched_at=api["fetched_at"], created_at=api["fetched_at"]))
    for match in re.finditer(r"(?<![\w@])@([\w.-]+)@([a-z0-9.-]+\.[a-z]+)", profile.get("bio") or "", re.I):
        name, host = match.groups()
        account = (name + "@" + host).casefold()
        person = next(p for p in targets.load() if target in p["profiles"])
        if match[0] in evidence and any(t["platform"] == "mastodon" and t["handle"].casefold() == account
                                        for t in person["profiles"]):
            links.append(dict(to_url=f"https://{host}/@{name}", to_platform="mastodon", to_handle_normalized=account,
                              edge_type="self_declared_bio_url", confidence=.8, evidence_url=api["url"],
                              evidence_field="description", evidence_raw_path=api["path"], evidence_snippet=match[0],
                              evidence_fetched_at=api["fetched_at"], created_at=api["fetched_at"]))
    # Some bios declare an Instagram handle without a URL entity.
    for match in re.finditer(r"\bInstagram\s*:\s*@([\w.]+)", profile.get("bio") or "", re.I):
        snippet, ig_handle = match.group(), match[1].casefold()
        person = next(p for p in targets.load() if target in p["profiles"])
        if snippet in evidence and any(t["platform"] == "instagram" and t["handle"].casefold() == ig_handle
                                       for t in person["profiles"]):
            links.append(dict(to_url=f"https://www.instagram.com/{ig_handle}/", to_platform="instagram",
                              to_handle_normalized=ig_handle, edge_type="self_declared_bio_url", confidence=.8,
                              evidence_url=api["url"], evidence_field="description", evidence_raw_path=api["path"],
                              evidence_snippet=snippet, evidence_fetched_at=api["fetched_at"], created_at=api["fetched_at"]))
    if image and urlsplit(image).hostname == "pbs.twimg.com":
        try:
            profile.update(cache_avatar(ctx, "x", handle, image, "x_avatar"))
        except PlatformBlocked:
            pass
    return profile, posts, links
