"""Public links published by an official site or profile aggregator."""
import html
import json
import re
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from requests import RequestException

from collector import targets
from collector.avatars import cache_avatar
from collector.http import PlatformBlocked
from collector.platforms.instagram import read
from collector.platforms.twitch import HOSTS
from collector.platforms.x import source

SOCIAL = {**HOSTS, "telegram.me": "telegram", "snapchat.com": "snapchat", "kwai.com": "kwai",
          "truthsocial.com": "truth_social", "gettr.com": "gettr", "linkedin.com": "linkedin",
          "channels.bip.ai": "bip", "nsosyal.com": "nsosyal", "patreon.com": "patreon"}


def destination_index(target):
    person = next(p for p in targets.load() if target in p["profiles"])
    known = {}
    for dest in person["profiles"]:
        platform = dest["platform"]
        for alias in [dest["handle"], *dest.get("aliases", []), dest.get("platform_user_id")]:
            if alias:
                known[platform, targets.norm_handle(platform, str(alias))] = targets.norm_handle(platform, dest["handle"])
    return known


def destination(url, known):
    parts = urlsplit(url)
    host = (parts.hostname or "").removeprefix("www.")
    platform = SOCIAL.get(host)
    handle = parts.path.strip("/")
    if host == "bsky.app" and handle.startswith("profile/"):
        platform, handle = "bluesky", handle.removeprefix("profile/")
    elif host == "github.com":
        platform = "github"
    elif handle.startswith("@") and ("mastodon", handle[1:].lower() + "@" + host) in known:
        platform, handle = "mastodon", handle[1:] + "@" + host
    if platform == "x" and "/" in handle:
        return platform, None
    dest = known.get((platform, targets.norm_handle(platform, handle))) if platform else None
    return platform, dest


def hub_excerpts(response, known):
    """Keep title and explicitly listed social destinations from cyber hubs."""
    if response.status_code != 200:
        return b""
    soup = BeautifulSoup(response.content, "html.parser")
    title = soup.title.get_text(strip=True) if soup.title else ""
    rows = ["<title>" + html.escape(title) + "</title>"]
    for match in re.finditer(r"\bTwitter\s*:\s*@([\w]+)\b", soup.get_text(" ", strip=True), re.I):
        if ("x", match[1].casefold()) in known:
            rows.append("<p>" + html.escape(match[0]) + "</p>")
    for a in soup.select("a[href]"):
        address = a["href"]
        direct = re.sub(r"^(?:https?://web.archive.org)?/web/\d+[a-z_]*/(https?://)", r"\1", address)
        if destination(direct, known)[1] and urlsplit(direct).scheme in {"https", "http"}:
            rows.append('<a href="' + html.escape(address, quote=True) + '"></a>')
    return "\n".join(rows).encode()


def collect(target, ctx):
    p, h = target["platform"], target["handle"]
    base = {"website": "https://www.", "linktree": "https://linktr.ee/", "taplink": "https://"}[p] + h
    if p == "website" and h == "coinbureau.com":
        base = "https://" + h
    base = target.get("url", base)
    url = target.get("wayback_url") or target.get("url") or base + ("/" if p in {"website", "taplink"} else "")
    method = ("wayback_snapshot" if target.get("wayback_url") else
              {"website": "hub_website_html", "taplink": "taplink_html", "linktree": "linktree_nextdata"}[p])
    options = dict(platform=p, handle=h, ua="firefox" if p == "linktree" else "browser")
    profile = dict(canonical_url=base, visibility="not_collected", raw_json="{}")
    known = destination_index(target)
    if p == "website" and target.get("url"):
        options["evidence_filter"] = lambda response: hub_excerpts(response, known)
    try:
        entry = ctx.fetch(url, source_method=method, **options)
        if p == "website" and entry["status"] in {301, 308} and entry.get("location"):
            redirect = urljoin(url, entry["location"])
            if redirect != url and urlsplit(redirect)[:2] == urlsplit(url)[:2]:
                entry = ctx.fetch(redirect, source_method=method, **options)
                url = redirect
    except PlatformBlocked as error:
        visibility = "not_collected" if error.entry["status"] == 429 else "login_walled"
        return dict(profile, visibility=visibility, **source(error.entry)), [], []
    profile.update(source(entry))
    if entry["status"] != 200:
        return profile, [], []
    page = read(entry)
    soup = BeautifulSoup(page, "html.parser")
    meta = {tag.get("property") or tag.get("name"): tag["content"] for tag in soup.select("meta[content]")}
    title = meta.get("og:title") or (soup.title and soup.title.get_text(strip=True))
    urls = [a["href"] for a in soup.select("a[href]")]
    text_snippets = {}
    if p == "website":
        for match in re.finditer(r"\bTwitter\s*:\s*@([\w]+)\b", soup.get_text(" ", strip=True), re.I):
            if ("x", match[1].casefold()) in known and match[0] in page:
                address = "https://x.com/" + match[1]
                urls.append(address)
                text_snippets[address] = match[0]
    payload = meta
    avatar = None
    if p == "taplink":
        data = re.search(r"window\.data\s*=\s*", page)
        if data:
            payload, _ = json.JSONDecoder().raw_decode(page[data.end():])
            for section in payload.get("fields", []):
                for block in section.get("items", []):
                    if not block.get("is_visible"):
                        continue
                    options_data = block.get("options")
                    if not isinstance(options_data, dict):
                        continue
                    title_text = options_data.get("title", "").casefold()
                    if "телеграм-канал" in title_text and "закрытый" not in title_text:
                        urls.append(options_data.get("value", ""))
                    urls.extend(item["v"] for item in options_data.get("items", [])
                                if item.get("v") and item.get("n") in {"youtube", "pr"}
                                and "спонсор" not in item.get("t", "").casefold())
        avatar = meta.get("og:image")
    if p == "linktree":
        script = soup.select_one("script#__NEXT_DATA__")
        props = json.loads(script.string)["props"]["pageProps"] if script and script.string else {}
        account = props.get("account") or {}
        if str(account.get("username", "")).lower() == h.lower():
            payload = account
            title = account.get("pageTitle") or title
            avatar = account.get("profilePictureUrl")
            profile.update(bio=account.get("description"), verified=props.get("isProfileVerified"))
            urls.extend(item["url"] for key in ("links", "socialLinks") for item in props.get(key, [])
                        if isinstance(item, dict) and item.get("url"))
    links = []
    declared_urls = []
    for address in dict.fromkeys(urls):
        snippet = text_snippets.get(address) or next((v for v in (address, html.escape(address), address.replace("/", r"\/"))
                        if v and len(v) <= 500 and v in page), None)
        if not snippet:
            continue
        direct = re.sub(r"^(?:https?://web.archive.org)?/web/\d+[a-z_]*/(https?://)", r"\1", address)
        if direct.startswith("//"):
            direct = "https:" + direct
        chain = [direct]
        hop_paths = []
        if p == "taplink" and urlsplit(direct).hostname == "vrlmv.com":
            try:
                chain, hop_paths = ctx.expand(direct, is_redirector=lambda u: urlsplit(u).hostname == "vrlmv.com",
                                   source_method="taplink_redirect", **options)
            except PlatformBlocked:
                break
            except RequestException:
                continue
        parts = urlsplit(chain[-1])
        platform, dest = destination(chain[-1], known)
        if not dest or parts.scheme not in {"https", "http"}:
            continue
        declared_urls.append(chain[-1])
        links.append(dict(to_url=chain[-1], to_handle_normalized=dest, to_platform=platform,
                          edge_type="hub_website" if p == "website" else "linktree",
                          confidence=.80 if p == "website" else .75, evidence_url=url,
                          evidence_field="footer" if p == "website" else "linktree.links",
                          evidence_raw_path=";".join([entry["path"], *hop_paths]), evidence_snippet=snippet,
                          redirect_chain_json=json.dumps(chain) if len(chain) > 1 else None,
                          evidence_fetched_at=entry["fetched_at"], created_at=entry["fetched_at"]))
    if links or (title and (payload or target.get("url"))):
        profile.update(display_name=title, visibility="public", raw_json=json.dumps(payload or {"title": title}),
                       declared_links_json=json.dumps(declared_urls))
    if avatar and ((urlsplit(avatar).hostname or "").endswith(".linktr.ee") or urlsplit(avatar).hostname == "taplink.st"):
        profile["avatar_url"] = avatar
        try:
            profile.update(cache_avatar(ctx, p, h, avatar, p + "_avatar"))
        except (PlatformBlocked, RequestException):
            pass
    return profile, [], links
