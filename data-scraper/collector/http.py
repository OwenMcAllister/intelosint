"""One sequential, audited HTTP session per collection run."""
import gzip
import hashlib
import json
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urldefrag, urljoin, urlsplit

import requests
from .db import now

AGENTS = {
    "api": "COMP426-OSINT-PoC/0.1 (UNC student project; public metadata only)",
    "browser": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    "firefox": "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
}
POST_HOSTS = {"gql.twitch.tv", "id.twitch.tv", "oauth2.googleapis.com"}


def append(path, record):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as out:
        out.write(json.dumps(record) + "\n")


class PlatformBlocked(RuntimeError):
    def __init__(self, message, entry=None):
        super().__init__(message)
        self.entry = entry


class HostUnavailable(requests.RequestException):
    """An earlier response walled this host for the current run."""


class Http:
    def __init__(self, run_id, refresh=False):
        self.run_id = run_id
        self.refresh = refresh
        self.log = Path(f"data/requests/{run_id}.jsonl")
        self.log.parent.mkdir(parents=True, exist_ok=True)
        self.log.touch()
        self.index = Path("data/raw/index.jsonl")
        self.cache = {}
        if self.index.exists():
            for line in self.index.read_text().splitlines():
                entry = json.loads(line)
                self.cache[entry["url"], entry.get("method", "GET"), entry.get("body_hash")] = entry
        self.session = requests.Session()
        self.session.trust_env = False
        self.last = {}
        self.seen = set()
        self.blocked = set()
        self.methods = set()
        self.requests = 0

    def fetch(self, url, *, platform, handle, source_method, method="GET", ua="api", body=None, headers=None, bot_token=None, oauth_form=None, evidence_filter=None):
        """Return response metadata (including raw path and redirect location). Never auto-follow."""
        url = urldefrag(url).url
        parsed = urlsplit(url)
        host = parsed.hostname
        if not host or parsed.scheme not in {"https", "http"} or parsed.username or parsed.password:
            raise ValueError("Invalid public URL")
        if method not in {"GET", "HEAD"} and not (method == "POST" and host in POST_HOSTS):
            raise ValueError("Unsupported HTTP method")
        if oauth_form is not None and (method, url) != ("POST", "https://id.twitch.tv/oauth2/token"):
            raise ValueError("Invalid OAuth endpoint")
        if url in self.seen:
            raise ValueError("URL already requested in this run")
        self.seen.add(url)
        digest = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest() if body is not None else None
        entry = self.cache.get((url, method, digest))
        cached = bool(oauth_form is None and entry and entry["status"] == 200 and Path(entry["path"]).is_file() and
                      ((not self.refresh and datetime.now(timezone.utc) - datetime.fromisoformat(
                          entry["fetched_at"].replace("Z", "+00:00")) < timedelta(days=7)) or host == "linktr.ee"))
        if host == "linktr.ee" and entry and not cached:
            raise ValueError("Linktree fetch already attempted")
        if not cached and host in self.blocked:
            raise HostUnavailable(host)
        if not cached:
            interval = 2.0 if host == "web.archive.org" else 1.1
            time.sleep(max(0, self.last.get(host, 0) + interval - time.monotonic()))
        start = time.monotonic()
        ts = now()
        status = size = 0
        self.methods.add(source_method)
        try:
            if cached:
                status = entry["status"]
                size = len(gzip.decompress(Path(entry["path"]).read_bytes()))
            else:
                self.requests += 1
                self.last[host] = start
                request_url = url
                if bot_token:
                    if host != "api.telegram.org" or not parsed.path.startswith("/bot_TOKEN_/"):
                        raise ValueError("Invalid bot endpoint")
                    request_url = url.replace("/bot_TOKEN_/", f"/bot{bot_token}/", 1)
                response = self.session.request(method, request_url, headers={**(headers or {}), "User-Agent": AGENTS[ua]},
                                                json=body, data=oauth_form, allow_redirects=False, timeout=30)
                status, size = response.status_code, len(response.content)
                location = response.headers.get("Location", "")
                if status in {401, 403, 429} or (response.is_redirect and re.search(r'login|sign[_-]?in', location, re.I)):
                    self.blocked.add(host)
                if oauth_form is not None:
                    if not cached and host in self.blocked:
                        raise PlatformBlocked(f"{platform}: {status} at {host}")
                    response.raise_for_status()
                    return response.json()["access_token"]
                mime = response.headers.get("Content-Type", "").lower()
                ext = "json" if "json" in mime else "html" if "html" in mime else "txt"
                safe = re.sub(r"[^a-z0-9._-]+", "_", handle.lower())
                if safe in {"", ".", ".."} or not re.fullmatch(r"[a-z0-9_]+", platform + "_" + source_method):
                    raise ValueError("Invalid raw storage identifier")
                stamp = datetime.fromisoformat(ts.replace("Z", "+00:00")).strftime("%Y%m%dT%H%M%SZ")
                path = Path("data/raw") / platform / safe / f"{stamp}-{source_method}.{ext}.gz"
                if path.exists():
                    raise ValueError("Raw evidence filename collision")
                content = response.content if evidence_filter is None else evidence_filter(response)
                blob = gzip.compress(content)
                if len(blob) >= 2_000_000:
                    raise ValueError("Raw response exceeds evidence size limit")
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(blob)
                entry = dict(url=url, path=str(path), fetched_at=ts, status=status, source_method=source_method,
                             method=method, body_hash=digest, location=location)
                append(self.index, entry)
        finally:
            append(self.log, dict(ts=ts, run_id=self.run_id, method=method, url=url, host=host, status=status,
                                  bytes=size, elapsed_ms=round((time.monotonic()-start)*1000), source_method=source_method,
                                  ua_class="api" if ua == "api" else "browser", from_cache=cached))
        if not cached and host in self.blocked:
            raise PlatformBlocked(f"{platform}: {status} at {host}", entry)
        return entry

    def expand(self, url, *, is_redirector, **kwargs):
        """Resolve only approved redirector URLs. Leave destination profile pages unfetched."""
        chain = [url]
        evidence = []
        while is_redirector(chain[-1]):
            if len(chain) > 5:
                raise ValueError("Redirect limit reached")
            entry = self.fetch(chain[-1], method="HEAD", **kwargs)
            if not (300 <= entry["status"] < 400 and entry["location"]):
                break
            hop = urlsplit(chain[-1])
            name = re.sub(r"[^a-zA-Z0-9._-]+", "-", hop.netloc + hop.path)
            path = Path("data/raw/redirects") / (name + ".txt.gz")
            record = (f"HEAD {entry['url']}\nStatus: {entry['status']}\n"
                      f"Location: {entry['location']}\n").encode()
            if path.exists() and gzip.decompress(path.read_bytes()) != record:
                path = path.with_name(name + "-" + hashlib.sha256(record).hexdigest() + ".txt.gz")
            path.parent.mkdir(parents=True, exist_ok=True)
            if not path.exists():
                path.write_bytes(gzip.compress(record, mtime=0))
            evidence.append(str(path))
            chain.append(urljoin(chain[-1], entry["location"]))
        return chain, evidence
