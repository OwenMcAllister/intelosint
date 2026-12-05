import re, json, sys
html = open(sys.argv[1], encoding='utf-8').read()
m = re.search(r'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">(.*?)</script>', html)
if not m:
    print("NO __UNIVERSAL_DATA_FOR_REHYDRATION__"); sys.exit(1)
d = json.loads(m.group(1))['__DEFAULT_SCOPE__']
print("scope keys:", sorted(d.keys())[:15])
ud = d.get('webapp.user-detail', {})
print("statusCode", ud.get('statusCode'), ud.get('statusMsg'), "needFix", ud.get('needFix'))
ui = ud.get('userInfo', {}); u = ui.get('user', {})
def red(v):
    if isinstance(v, str) and len(v) > 70: return v[:70] + '...'
    return v
print(json.dumps({k: red(u.get(k)) for k in ['id','uniqueId','nickname','signature','bioLink','verified','createTime','avatarLarger','region','language','secUid','privateAccount','ttSeller','commerceUserInfo']}, indent=None, ensure_ascii=False))
print("stats", ui.get('stats'))
abt = d.get('webapp.a-b', {}); print("a-b present:", bool(abt))
