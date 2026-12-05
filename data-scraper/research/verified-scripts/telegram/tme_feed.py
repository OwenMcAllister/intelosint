import sys, json, re, time, requests, bs4
UA={'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'}
def feed(ch, params=None):
    r=requests.get(f'https://t.me/s/{ch}',headers=UA,timeout=20,allow_redirects=False,params=params)
    rec={'channel':ch,'params':params,'status':r.status_code,'location':r.headers.get('location'),'bytes':len(r.text)}
    if r.status_code!=200: return rec
    open(f'out/tme_s_{ch}_{(params or {}).get("before","latest")}.html','w').write(r.text)
    s=bs4.BeautifulSoup(r.text,'html.parser')
    t=s.select_one('.tgme_channel_info_header_title'); u=s.select_one('.tgme_channel_info_header_username')
    d=s.select_one('.tgme_channel_info_description')
    rec.update({'title':t.get_text(' ',strip=True) if t else None,'username':u.get_text(strip=True) if u else None,
      'verified':bool(s.select_one('.tgme_channel_info_header_labels .verified-icon')),
      'description':(d.get_text(' ',strip=True)[:200] if d else None),
      'desc_hrefs':[a.get('href') for a in d.select('a')] if d else [],
      'counters':[c.get_text(' ',strip=True) for c in s.select('.tgme_channel_info_counter')]})
    msgs=s.select('.tgme_widget_message')
    rec['n_posts']=len(msgs)
    def post(m):
        tx=m.select_one('.tgme_widget_message_text'); v=m.select_one('.tgme_widget_message_views'); tm=m.select_one('time')
        lp=m.select_one('a.tgme_widget_message_link_preview')
        return {'data_post':m.get('data-post'),'datetime':tm.get('datetime') if tm else None,'views':v.get_text(strip=True) if v else None,
                'text':(tx.get_text(' ',strip=True)[:120] if tx else None),'text_hrefs':[a.get('href') for a in tx.select('a')][:5] if tx else [],
                'link_preview':lp.get('href') if lp else None}
    if msgs:
        rec['first_post_on_page']=post(msgs[0]); rec['latest_post']=post(msgs[-1])
        rec['all_outbound_hrefs']=sorted({a.get('href') for m in msgs for a in m.select('.tgme_widget_message_text a, a.tgme_widget_message_link_preview') if a.get('href') and not a.get('href').startswith('https://t.me/')})[:15]
    return rec
res=[]
for ch in ['durov','telegram']:
    res.append(feed(ch)); time.sleep(1.2)
res.append(feed('durov',{'before':'2'})); time.sleep(1.2)
res.append(feed('nasa')); time.sleep(1.2)
res.append(feed('pythontelegrambotgroup'))
json.dump(res,open('out/tme_feed.json','w'),ensure_ascii=False,indent=1)
print(json.dumps(res,ensure_ascii=False,indent=1))
