import re, html, sys, urllib.parse
def tg(path):
    s=open(path,encoding='utf-8',errors='replace').read()
    out={}
    m=re.search(r'tgme_page_title[^>]*>(.*?)</div>',s,re.S); out['title']=re.sub(r'<[^>]+>',' ',html.unescape(m.group(1))).strip() if m else None
    out['verified']='verified-icon' in s
    m=re.search(r'tgme_page_extra[^>]*>(.*?)</div>',s,re.S); out['extra']=re.sub(r'<[^>]+>',' ',html.unescape(m.group(1))).strip() if m else None
    m=re.search(r'tgme_page_description[^>]*>(.*?)</div>',s,re.S); out['desc']=re.sub(r'<[^>]+>',' ',html.unescape(m.group(1))).strip() if m else None
    m=re.search(r'og:description" content="([^"]*)"',s); out['og_desc']=html.unescape(m.group(1)) if m else None
    out['hrefs']=sorted(set(h for h in re.findall(r'href="(https?://[^"]+)"',s) if not any(d in h for d in ['telegram.org','telesco.pe','t.me/'+path.split('/')[-1]])))
    return out
def yt(path):
    s=open(path,encoding='utf-8',errors='replace').read()
    out={}
    m=re.search(r'<title>(.*?)</title>',s); out['title']=html.unescape(m.group(1)) if m else None
    m=re.search(r'"vanityChannelUrl":"([^"]+)"',s); out['vanity']=m.group(1) if m else None
    m=re.search(r'"externalId":"([^"]+)"',s); out['channelId']=m.group(1) if m else None
    out['extlinks']=re.findall(r'"channelExternalLinkViewModel":\{"title":\{"content":"([^"]+)"\},"link":\{"content":"([^"]+)"',s)
    for k in ['subscriberCountText','videoCountText','viewCountText','joinedDateText','country']:
        m=re.search(r'"'+k+r'":\{(?:"simpleText"|"content"):"([^"]+)"',s); out[k]=m.group(1) if m else None
    m=re.search(r'"channelMetadataRenderer":\{"title":"([^"]+)","description":"((?:[^"\\]|\\.)*)"',s)
    out['desc']=(m.group(2)[:600] if m else None)
    return out
for p in sys.argv[1:]:
    print('=====',p)
    d = tg(p) if 'tme_' in p else yt(p)
    for k,v in d.items(): print(' ',k,':',v)
