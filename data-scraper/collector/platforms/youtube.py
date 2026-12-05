"""Public channel metadata and links from YouTube's own About panel."""
import json
import os
import re
from urllib.parse import parse_qs, urlencode, urlsplit

from requests import RequestException
from yt_dlp import YoutubeDL
from yt_dlp.extractor.youtube import YoutubeTabIE
from yt_dlp.utils import parse_count, unified_strdate

from collector import targets
from collector.avatars import cache_avatar
from collector.http import PlatformBlocked
from collector.platforms.twitch import HOSTS
from collector.platforms.x import read, source


def values(node, key):
    if isinstance(node, dict):
        if key in node:
            yield node[key]
        for child in node.values():
            yield from values(child, key)
    elif isinstance(node, list):
        for child in node:
            yield from values(child, key)


def initial(html):
    match = re.search(r'var ytInitialData\s*=\s*', html)
    if match is None:
        match = re.search(r'<script\b[^>]*\bid="yt-initial-data"[^>]*>\s*', html)
    return json.JSONDecoder().raw_decode(html, match.end())[0] if match else {}


def about_links(about, html, entry, target):
    person = next(p for p in targets.load() if target in p["profiles"])
    known = {(t["platform"], targets.norm_handle(t["platform"], t["handle"])) for t in person["profiles"]}
    hosts = {**HOSTS, "twitch.tv": "twitch", "telegram.me": "telegram",
             "channels.bip.ai": "bip", "nsosyal.com": "nsosyal"}
    for item in values(about.get("links"), "channelExternalLinkViewModel"):
        link = item.get("link", {})
        label = link.get("content", "")
        for address in values(link, "url"):
            parts = urlsplit(address)
            url = parse_qs(parts.query).get("q", [""])[0] if parts.path == "/redirect" else address
            if not urlsplit(url).scheme and url.split("/")[0].lower() in hosts:
                url = "https://" + url
            parts = urlsplit(url)
            host = (parts.hostname or "").removeprefix("www.")
            platform = hosts.get(host, "website")
            name = host if platform == "website" else parts.path.strip("/")
            if platform == "bip":
                name = name.removeprefix("join/")
            handle = targets.norm_handle(platform, name)
            if parts.scheme not in {"http", "https"} or (platform, handle) not in known:
                continue
            snippet = next((s for s in (url, label, address) if s and len(s) <= 500 and s in html
                            and (host in s.lower() and handle in s.lower())), None)
            if snippet:
                yield dict(to_url=url, to_handle_normalized=handle, to_platform=platform, edge_type="about_panel",
                           confidence=.85, evidence_url=entry["url"], evidence_field="about_links",
                           evidence_raw_path=entry["path"], evidence_snippet=snippet,
                           evidence_fetched_at=entry["fetched_at"], created_at=entry["fetched_at"])
            break


def restricted_about(response):
    data = initial(response.text) if response.status_code == 200 else {}
    md = data.get("metadata", {}).get("channelMetadataRenderer")
    if not md:
        return b""
    about = next(values(data, "aboutChannelViewModel"), {})
    summary = {k: about[k] for k in ("joinedDateText", "videoCountText", "links") if k in about}
    kept = {"metadata": {"channelMetadataRenderer": md}, "aboutChannelViewModel": summary}
    # Keep only channel-level counts and badges from the header. The rest of
    # the response may contain featured videos or outbound post links.
    if data.get("header"):
        with YoutubeDL({"quiet": True}) as downloader:
            meta = YoutubeTabIE(downloader)._extract_metadata_from_tabs(md.get("externalId"), data)
        kept["channelStats"] = {"verified": bool(meta.get("channel_is_verified")),
                                "subscribers": meta.get("channel_follower_count")}
    return ("var ytInitialData = " + json.dumps(kept, ensure_ascii=False)).encode()


def restricted_videos(response):
    data = initial(response.text) if response.status_code == 200 else {}
    tab = next((t for t in values(data.get("contents"), "tabRenderer")
                if t.get("selected") and t.get("title") == "Videos"), {})
    ids = []
    for item in values(tab.get("content"), "richItemRenderer"):
        content = item.get("content", {})
        lockup = content.get("lockupViewModel", {})
        video_id = (lockup.get("contentId") if lockup.get("contentType") == "LOCKUP_CONTENT_TYPE_VIDEO"
                    else content.get("videoRenderer", {}).get("videoId"))
        if isinstance(video_id, str) and re.fullmatch(r"[a-zA-Z0-9_-]{11}", video_id):
            ids.append(video_id)
    return json.dumps(ids[:5]).encode()


def collect(target, ctx):
    handle = target["handle"]
    path = "channel/" + handle if handle.startswith("UC") else "@" + handle
    legacy = {"recrent": "c/RecrentChannel", "Dendi": "user/Dendiboss",
              "PresidentGovUa": "user/PresidentGovUa", "banderitax": "banderitax",
              "USYK17": "c/USYK17", "HellYeahPlayReact": "channel/UC2oIn4q3AiBK5-I-NbqMvFw"}
    base = "https://www.youtube.com/" + legacy.get(handle, path)
    opts = dict(platform="youtube", handle=handle)
    profile = dict(canonical_url=base, visibility="not_collected", raw_json="{}")
    posts, links = [], []
    try:
        key = os.getenv("YOUTUBE_API_KEY")
        if key:
            query = {"part": "snippet,statistics", **({"id": target["platform_user_id"]}
                     if target.get("platform_user_id") else {"forHandle": handle})}
            api = ctx.fetch("https://www.googleapis.com/youtube/v3/channels?" + urlencode(query),
                            source_method="yt_data_api", headers={"X-Goog-Api-Key": key}, **opts)
            items = json.loads(read(api)).get("items", []) if api["status"] == 200 else []
            profile.update(source(api))
            if items:
                item = items[0]
                info, stats = item["snippet"], item["statistics"]
                profile.update(platform_user_id=item["id"], display_name=info["title"], bio=info.get("description"),
                               account_created_at=info.get("publishedAt"), post_count=stats.get("videoCount"),
                               follower_count=stats.get("subscriberCount"), follower_count_exact=0,
                               avatar_url=info["thumbnails"]["default"]["url"], raw_json=json.dumps(item),
                               visibility="public")
        headers = {"Accept-Language": "en-US,en;q=0.9", "Cookie": "SOCS=CAI"}
        page = ctx.fetch(base + "/about", source_method="yt_about_html", ua="browser", headers=headers, **opts,
                         evidence_filter=restricted_about if ctx.restrict_posts else None)
        location = urlsplit(page.get("location") or "")
        if not ctx.cyber_cohort and page["status"] in {301, 302, 303, 307, 308} and location.scheme == "https" and location.hostname == "consent.youtube.com":
            page = ctx.fetch(location.geturl(), source_method="yt_about_consent", ua="browser",
                             headers={"Cookie": "SOCS=CAI; CONSENT=YES+cb"}, **opts)
        html = read(page)
        data = initial(html)
        md = data.get("metadata", {}).get("channelMetadataRenderer", {})
        about = next(values(data, "aboutChannelViewModel"), {})
        if profile["visibility"] != "public":
            profile.update(source(page))
        if not md:
            return profile, posts, links
        with YoutubeDL({"quiet": True}) as downloader:
            extractor = YoutubeTabIE(downloader)
            meta = extractor._extract_metadata_from_tabs(handle, data)
        if profile["visibility"] != "public":
            joined = (about.get("joinedDateText") or {}).get("content", "").removeprefix("Joined ")
            date = unified_strdate(joined) if joined else None
            count = parse_count(about.get("videoCountText"))
            home = next((tab for tab in values(data.get("contents"), "tabRenderer")
                         if tab.get("selected") and tab.get("title") == "Home"), {})
            if count is None and any(state.get("description", {}).get("simpleText") == "This channel doesn't have any content"
                                     for state in values(home.get("content"), "channelOwnerEmptyStateRenderer")):
                count = 0
            profile.update(platform_user_id=md.get("externalId"), display_name=md.get("title"),
                           bio=md.get("description"), visibility="public",
                           follower_count=meta.get("channel_follower_count"), follower_count_exact=0,
                           post_count=count, raw_json=json.dumps(md),
                           account_created_at=f"{date[:4]}-{date[4:6]}-{date[6:]}" if date else None,
                           avatar_url=next(values(md.get("avatar"), "url"), None))
        profile.update(canonical_url=md.get("vanityChannelUrl") or base)
        if data.get("header"):
            profile["verified"] = int(bool(meta.get("channel_is_verified")))
        stats = data.get("channelStats") if ctx.restrict_posts else None
        if stats:
            profile["verified"] = int(stats["verified"])
            if stats["subscribers"] is not None and profile.get("follower_count") is None:
                profile["follower_count"] = stats["subscribers"]
        links = list(about_links(about, html, page, target))
        videos = ctx.fetch(base + "/videos", source_method="yt_dlp", ua="browser", headers=headers, **opts,
                           evidence_filter=restricted_videos if ctx.restrict_posts else None)
        if ctx.restrict_posts:
            for vid in json.loads(read(videos)):
                posts.append(dict(platform_post_id=vid, url="https://www.youtube.com/watch?v=" + vid,
                                  source_method="yt_dlp", fetched_at=videos["fetched_at"]))
            return profile, posts, links
        contents = initial(read(videos)).get("contents", {})
        tab = next((tab for tab in values(contents, "tabRenderer")
                    if tab.get("selected") and tab.get("title") == "Videos"), {})
        for item in values(tab.get("content"), "richItemRenderer"):
            content = item.get("content", {})
            lockup = content.get("lockupViewModel", {})
            if lockup.get("contentType") == "LOCKUP_CONTENT_TYPE_VIDEO":
                video = extractor._extract_lockup_view_model(lockup)
            else:
                video = extractor._video_entry(content.get("videoRenderer", {}))
            if video and video.get("id"):
                posts.append(dict(platform_post_id=video["id"], url=video["url"], text=video.get("title"),
                                  view_count=video.get("view_count"), raw_json=json.dumps(content),
                                  source_method="yt_dlp", fetched_at=videos["fetched_at"]))
                if len(posts) == 5:
                    break
        image = profile.get("avatar_url")
        if image and (urlsplit(image).hostname or "").endswith((".ggpht.com", ".googleusercontent.com")):
            profile.update(cache_avatar(ctx, "youtube", handle, image, "youtube_avatar"))
    except PlatformBlocked as error:
        if profile["visibility"] != "public":
            profile.update(source(error.entry), visibility="login_walled")
    except RequestException:
        if "source_url" not in profile:
            raise
    return profile, posts, links
