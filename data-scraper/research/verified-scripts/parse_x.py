import re,html,sys
for p in sys.argv[1:]:
    s=open(p,encoding='utf-8',errors='replace').read()
    print('=====',p)
    m=re.search(r'<title>(.*?)</title>',s,re.S); print(' title:',html.unescape(m.group(1)) if m else None)
    def seg(tid):
        m=re.search(r'data-testid="'+tid+r'"[^>]*>(.*?)(?=<div class="css-175oi2r r-1adg3ll|data-testid="(?!'+tid+')[A-Za-z]+")',s,re.S)
        return m.group(1) if m else None
    for tid in ['UserName','UserDescription','UserUrl','UserLocation','UserJoinDate','UserProfessionalCategory','empty_state_header_text','empty_state_body_text']:
        m=re.search(r'data-testid="'+tid+r'"(.{0,3000}?)</div></div>',s,re.S)
        if m:
            t=re.sub(r'<img[^>]+alt="([^"]*)"[^>]*>',r'\1',m.group(1)); t=re.sub(r'<[^>]+>','',t); t=html.unescape(re.sub(r'\s+',' ',t)).strip()
            print(f' {tid}:',t[:500])
    # follower/following counts
    for m in re.findall(r'href="/[^"/]+/(verified_followers|following)"[^>]*>(.*?)</a>',s,re.S)[:2]:
        print(' ',m[0],':',html.unescape(re.sub(r'<[^>]+>','',m[1]))[:60])
    for m in re.findall(r'(?:aria-label="|>)([\d.,]+[KM]?) (Followers|Following|posts)',s)[:4]: print('  count:',m)
    print(' verified badge:', 'aria-label="Verified account"' in s or 'verificationBadge' in s)
    hrefs=sorted(set(re.findall(r'href="(https?://[^"]+)"',s)))
    for h in hrefs:
        if any(d in h for d in ['twimg.com','x.com/i/','x.com/tos','x.com/privacy','help.x.com','twitter.com/tos','twitter.com/privacy','business.x.com','ads.x.com','developer.x.com','about.x.com','legal.x.com','x.com/settings','x.com/explore','x.com/login','x.com/signup','accounts.google','appleid.apple','apps.apple','play.google','status.twitterstat','marketing.x.com','blog.x.com','careers.x.com','x.com/en/']): continue
        print('  href:',html.unescape(h)[:160])
    # t.co links with display text
    for m in re.findall(r'<a[^>]+href="(https://t\.co/[^"]+)"[^>]*>(.*?)</a>',s,re.S)[:10]:
        print('  t.co:',m[0],'=>',html.unescape(re.sub(r'<[^>]+>','',m[1]))[:120])
    t=re.sub(r'<script.*?</script>',' ',s,flags=re.S); t=re.sub(r'<[^>]+>',' | ',t); t=re.sub(r'(\s*\|\s*)+',' | ',t); t=html.unescape(t)
    i=t.find('Joined'); print(' JOINED CTX:',t[max(0,i-900):i+200] if i>=0 else None)
    for m in re.finditer(r"(doesn.t exist|Not Found|Hmm\.\.\.|Try searching|suspended)",t): print(' ERRCTX:',t[max(0,m.start()-200):m.end()+200]); break
