import gzip
import hashlib
import re
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit

import imagehash
from PIL import Image, UnidentifiedImageError


def telegram_avatar(ctx, handle, url):
    host = urlsplit(url).hostname or ""
    if not host.endswith((".telesco.pe", ".cdn-telegram.org", ".telegram-cdn.org")):
        return {}
    return cache_avatar(ctx, "telegram", handle, url, "tme_avatar")


def cache_avatar(ctx, platform, handle, url, method):
    if getattr(ctx, "cyber_cohort", False):
        return {}
    entry = ctx.fetch(url, platform=platform, handle=handle, source_method=method, ua="browser")
    if entry["status"] != 200:
        return {}
    data = gzip.decompress(Path(entry["path"]).read_bytes())
    try:
        with Image.open(BytesIO(data)) as img:
            ext = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}.get(img.format)
            if not ext:
                return {}
            phash = str(imagehash.phash(img))
    except UnidentifiedImageError:
        return {}
    safe = re.sub(r"[^a-z0-9._-]+", "_", handle.lower())
    path = Path("data/avatars") / f"{platform}-{safe}.{ext}"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return dict(avatar_path=str(path), avatar_sha256=hashlib.sha256(data).hexdigest(), avatar_phash=phash)
