import json, sys, os, glob
from playwright.sync_api import sync_playwright
login = sys.argv[1]
gql_hits = []
statuses = []
def on_resp(r):
    try:
        if 'gql.twitch.tv/gql' in r.url and r.request.method == 'POST':
            body = r.request.post_data or ''
            statuses.append(r.status)
            if any(k in body for k in ('socialMedias', 'ChannelPanels', 'ChannelShell', 'ChannelAboutPage')):
                gql_hits.append({'status': r.status, 'req_hdr_keys': [k for k in r.request.headers.keys() if k.lower() in ('client-integrity','device-id','client-id','authorization','client-session-id')], 'ops': [o.get('operationName') for o in json.loads(body)] if body.startswith('[') else json.loads(body).get('operationName'), 'json': r.json()})
    except Exception as e:
        pass
with sync_playwright() as p:
    try:
        b = p.chromium.launch(headless=True)
    except Exception as e:
        exe = glob.glob(os.path.expanduser('~/.cache/ms-playwright/chromium-*/chrome-linux/chrome'))[0]
        print('default launch failed, using', exe, '|', str(e)[:120])
        b = p.chromium.launch(headless=True, executable_path=exe)
    ctx = b.new_context(viewport={'width': 1366, 'height': 900}, locale='en-US')
    pg = ctx.new_page()
    pg.on('response', on_resp)
    resp = pg.goto(f'https://www.twitch.tv/{login}/about', wait_until='domcontentloaded', timeout=60000)
    print('nav status', resp.status, resp.url)
    try:
        pg.wait_for_load_state('networkidle', timeout=30000)
    except Exception as e:
        print('networkidle timeout (ok)')
    pg.wait_for_timeout(5000)
    print('title:', pg.title())
    links = sorted({a.get_attribute('href') for a in pg.query_selector_all('a[href^=http]') if a.get_attribute('href') and 'twitch.tv' not in a.get_attribute('href')})
    print('external links in DOM (%d):' % len(links), links[:25])
    main_txt = ''
    try:
        main_txt = pg.inner_text('main')
    except Exception:
        main_txt = pg.inner_text('body')
    import re
    print('text snippets:', [m for m in re.findall(r'[^\n]*(?:followers|Verified Partner|Partner)[^\n]*', main_txt)][:6])
    print('main text head:', main_txt[:500].replace('\n', ' | '))
    pg.screenshot(path=f'pw_about_{login}.png', full_page=False)
    b.close()
print('gql POSTs observed:', len(statuses), 'status counts:', {s: statuses.count(s) for s in set(statuses)})
print('matching gql responses:', len(gql_hits))
for h in gql_hits[:6]:
    print('--- ops', h['ops'], 'status', h['status'], 'req hdrs', h.get('req_hdr_keys'))
    s = json.dumps(h['json'], ensure_ascii=False)
    for key in ('socialMedias', 'panels', 'errors'):
        i = s.find(key)
        if i >= 0: print(f'   {key}@{i}:', s[i:i+400])
json.dump(gql_hits, open(f'pw_gql_{login}.json', 'w'))
