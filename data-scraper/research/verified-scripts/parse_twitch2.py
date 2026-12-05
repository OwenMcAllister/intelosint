import sys,re,html
s=open(sys.argv[1],encoding='utf-8',errors='replace').read()
print(f"--- {sys.argv[1]} ({len(s)} bytes) ---")
t=re.search(r'<title>(.*?)</title>',s,re.S); print("title:",html.unescape(t.group(1)).strip() if t else None)
skip=('twitch.tv','twitchcdn','jtvnw','amazon','twitchsvc','ttvnw')
seen=set()
for m in re.finditer(r'<a\b([^>]*?)href="(https?://[^"]+)"([^>]*)>(.*?)</a>',s,re.S):
    u=html.unescape(m.group(2))
    if any(k in u.lower() for k in skip): continue
    txt=re.sub(r'\s+',' ',html.unescape(re.sub(r'<[^>]+>',' ',m.group(4)))).strip()
    alt=re.search(r'alt="([^"]*)"',m.group(4)); aria=re.search(r'aria-label="([^"]*)"',m.group(1)+m.group(3))
    key=(u,txt)
    if key in seen: continue
    seen.add(key); print(f"  ext: {u}  text={txt!r} alt={alt.group(1) if alt else None!r} aria={aria.group(1) if aria else None!r}")
for p in re.findall(r'<div class="[^"]*channel-panels[^"]*".*?</section>',s,re.S)[:1]:
    txt=html.unescape(re.sub(r'<[^>]+>',' ',p)); txt=re.sub(r'\s+',' ',txt); print("panel text:",txt[:1200])
