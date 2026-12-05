import sys,re,html
s=open(sys.argv[1],encoding='utf-8',errors='replace').read()
print(f"--- {sys.argv[1]} ({len(s)} bytes) ---")
t=re.search(r'<title>(.*?)</title>',s,re.S); print("title:",html.unescape(t.group(1)).strip() if t else None)
m=re.search(r'<meta name="description" content="([^"]*)"',s); print("meta desc:",html.unescape(m.group(1))[:300] if m else None)
# channel panels: links inside panel areas; also social links in about section
hrefs=re.findall(r'href="(https?://[^"]+)"',s)
ext=sorted(set(u for u in hrefs if 'twitch.tv' not in u and 'twitchcdn' not in u and 'jtvnw' not in u and 'amazon' not in u.lower() and 'twitchsvc' not in u))
for u in ext: print("  ext:",html.unescape(u))
# panel text content
for p in re.findall(r'<div class="[^"]*channel-panels[^"]*".*?</section>',s,re.S)[:1]:
    txt=html.unescape(re.sub(r'<[^>]+>',' ',p)); txt=re.sub(r'\s+',' ',txt); print("panel text:",txt[:1500])
# social links block (ScAboutSocial / socialLinks)
for sm in re.finditer(r'data-a-target="link-to-social"[^>]*href="([^"]+)"|href="([^"]+)"[^>]*data-a-target="link-to-social"',s):
    print("  social-link:",sm.group(1) or sm.group(2))
for sm in re.finditer(r'class="[^"]*social-media-link[^"]*"[^>]*href="([^"]+)"',s): print("  social-media-link:",sm.group(1))
