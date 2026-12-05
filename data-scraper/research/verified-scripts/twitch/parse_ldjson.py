import sys,re,json
h=open(sys.argv[1],encoding='utf-8',errors='replace').read()
blocks=re.findall(r'<script type="application/ld\+json">(.*?)</script>',h,re.S)
print("ld+json blocks:",len(blocks))
for b in blocks:
    try: d=json.loads(b)
    except Exception as e: print("parse err",e); continue
    nodes=d.get('@graph',[d]) if isinstance(d,dict) else d
    for n in nodes:
        t=n.get('@type')
        if t=='ProfilePage':
            me=n.get('mainEntity',{})
            print("ProfilePage.dateModified:",n.get('dateModified'))
            print("mainEntity keys:",list(me.keys()))
            for k in ('@type','name','alternateName','description','image','url','sameAs','identifier'):
                v=me.get(k)
                if isinstance(v,str): v=v[:90]
                print(f"  {k}: {v}")
            _is=me.get("interactionStatistic"); _is=_is if isinstance(_is,list) else ([_is] if _is else [])
            for s in _is:
                print("  interactionStatistic:",s.get('interactionType'),s.get('userInteractionCount'))
        elif t=='ItemList':
            items=n.get('itemListElement',[])
            print("ItemList items:",len(items))
            if items:
                it=items[0].get('item',items[0])
                print("  first item type:",it.get('@type'),"keys:",list(it.keys())[:12])
                print("  name:",str(it.get('name'))[:80],"| uploadDate:",it.get('uploadDate'),"| url:",str(it.get('url'))[:70])
        else:
            print("node type:",t)
# og tags
for m in re.findall(r'<meta[^>]+(?:property|name)="(og:[a-z:_]+|description|twitter:[a-z:_]+)"[^>]*content="([^"]*)"',h):
    print("meta",m[0],"=",m[1][:100])
for m in re.findall(r'<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="(og:[a-z:_]+|description|twitter:[a-z:_]+)"',h):
    print("meta",m[1],"=",m[0][:100])
print("title:",re.findall(r'<title>(.*?)</title>',h)[:1])
