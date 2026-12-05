import sys, json, re, time, requests, bs4
UA={'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'}
out=[]
for h in sys.argv[1:]:
    r=requests.get(f'https://t.me/{h}',headers=UA,timeout=20)
    open(f'out/tme_{h}.html','w').write(r.text)
    s=bs4.BeautifulSoup(r.text,'html.parser')
    og={m['property']:m['content'] for m in s.find_all('meta',property=True) if m['property'].startswith(('og:','al:'))}
    title=s.select_one('.tgme_page_title')
    extra=[e.get_text(' ',strip=True) for e in s.select('.tgme_page_extra')]
    d=s.select_one('.tgme_page_description')
    desc_links=[a.get('href') for a in d.select('a')] if d else []
    desc_text=d.get_text(' ',strip=True) if d else None
    urls=re.findall(r'https?://[^\s<"\']+|(?<![\w/])[\w.-]+\.(?:com|org|net|io|me|tv|gov)\b[^\s<"\']*', desc_text or '')
    photo=s.select_one('.tgme_page_photo_image')
    ctx=[(a.get_text(strip=True),a.get('href')) for a in s.select('a.tgme_page_context_link')]
    btn=[a.get_text(strip=True) for a in s.select('a.tgme_action_button_new, .tgme_page_action a')]
    rec={'handle':h,'status':r.status_code,'bytes':len(r.text),'server':r.headers.get('server'),'rate_headers':{k:v for k,v in r.headers.items() if 'rate' in k.lower() or 'retry' in k.lower()},
         'og':{k:(v[:140]+'...' if len(v)>140 else v) for k,v in og.items()},
         'page_title':title.get_text(' ',strip=True) if title else None,
         'verified':bool(s.select_one('.tgme_page_title .verified-icon')),
         'extra':extra,'desc':(desc_text[:300] if desc_text else None),'desc_anchor_hrefs':desc_links,'desc_raw_urls':urls,
         'photo_src':(photo['src'][:90]+'...') if photo else None,'context_links':ctx,'buttons':btn}
    out.append(rec); print(json.dumps(rec,ensure_ascii=False,indent=1)); time.sleep(1.2)
json.dump(out,open('out/tme_preview.json','w'),ensure_ascii=False,indent=1)
