import re, json, sys
html = open(sys.argv[1], encoding='utf-8').read()
m = re.search(r'var ytInitialData = (\{.*?\});</script>', html)
if not m:
    print("NO ytInitialData"); sys.exit(1)
d = json.loads(m.group(1))
def walk(o):
    if isinstance(o, dict):
        if 'aboutChannelViewModel' in o: yield o['aboutChannelViewModel']
        for v in o.values(): yield from walk(v)
    elif isinstance(o, list):
        for v in o: yield from walk(v)
a = next(walk(d), None)
md = d.get('metadata', {}).get('channelMetadataRenderer', {})
out = {'title': md.get('title'), 'channelId': md.get('externalId'), 'vanity': md.get('vanityChannelUrl'),
       'description': (md.get('description') or '')[:80], 'keywords': (md.get('keywords') or '')[:60],
       'avatar': (md.get('avatar', {}).get('thumbnails', [{}])[-1].get('url') or '')[:70],
       'isFamilySafe': md.get('isFamilySafe'), 'availableCountryCodes_n': len(md.get('availableCountryCodes', []) or [])}
if a:
    out.update({'subscribers': a.get('subscriberCountText'), 'views': a.get('viewCountText'), 'videos': a.get('videoCountText'),
                'joined': (a.get('joinedDateText') or {}).get('content'), 'country': a.get('country'),
                'canonicalChannelUrl': a.get('canonicalChannelUrl'),
                'links': [(l['channelExternalLinkViewModel']['title']['content'], l['channelExternalLinkViewModel']['link']['content']) for l in a.get('links', [])]})
else:
    out['aboutChannelViewModel'] = None
print(json.dumps(out, indent=None, ensure_ascii=False))
