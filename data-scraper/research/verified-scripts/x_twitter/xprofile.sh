#!/usr/bin/env bash
# Usage: ./xprofile.sh <handle>   -- two public GETs, no credentials, no POST.
# 1) GET x.com/<handle>  : server-rendered profile HTML; response Set-Cookie carries a guest token (gt=...)
# 2) GET api.x.com GraphQL UserByScreenName with that guest token + X's public web bearer (stale 2023 queryId, still accepted)
set -euo pipefail
H="$1"; D=$(mktemp -d /tmp/osint-verify/x_twitter/run.XXXX)
UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
BEARER='AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA'
curl -s --max-time 30 -A "$UA" -D "$D/h.txt" -o "$D/page.html" "https://x.com/$H"
GT=$(grep -oE 'gt=[0-9]+' "$D/h.txt" | head -1 | cut -d= -f2)
curl -s --max-time 30 -G -A "$UA" -H "Authorization: Bearer $BEARER" -H "x-guest-token: $GT" \
  --data-urlencode "variables={\"screen_name\":\"$H\",\"withSafetyModeUserFields\":true}" \
  --data-urlencode 'features={"hidden_profile_subscriptions_enabled":true,"responsive_web_graphql_exclude_directive_enabled":true,"verified_phone_label_enabled":false,"highlights_tweets_tab_ui_enabled":true,"creator_subscriptions_tweet_preview_api_enabled":true,"responsive_web_graphql_skip_user_profile_image_extensions_enabled":false,"responsive_web_graphql_timeline_navigation_enabled":true}' \
  --data-urlencode 'fieldToggles={"withAuxiliaryUserLabels":false}' \
  -o "$D/user.json" -w "graphql HTTP %{http_code}\n" 'https://api.x.com/graphql/G3KGOASz96M-Qu0nwmGXNg/UserByScreenName'
python3 -I - "$D" <<'PY'
import json,re,sys,html
d=sys.argv[1]; page=open(f"{d}/page.html",encoding="utf-8",errors="replace").read()
u=json.load(open(f"{d}/user.json"))["data"]["user"]["result"]; L=u["legacy"]
def meta(k): m=re.search(r'<meta (?:name|property)="%s" content="([^"]*)"'%re.escape(k),page); return html.unescape(m.group(1)) if m else None
out={"id":u["rest_id"],"name":L["name"],"handle":L["screen_name"],"bio":L["description"],
 "website":(L.get("entities",{}).get("url",{}).get("urls") or [{}])[0].get("expanded_url"),
 "bio_urls":[x.get("expanded_url") for x in L.get("entities",{}).get("description",{}).get("urls",[])],
 "location":L.get("location"),"created_at":L["created_at"],"followers":L["followers_count"],"following":L["friends_count"],
 "posts":L["statuses_count"],"blue_verified":u.get("is_blue_verified"),"verified_type":L.get("verified_type"),
 "pinned_ids":L.get("pinned_tweet_ids_str"),"avatar":L["profile_image_url_https"].replace("_normal","_400x400"),"banner":L.get("profile_banner_url"),
 "ssr":{"og:title":meta("og:title"),"og:description":meta("og:description"),"og:image":meta("og:image"),"posts":meta("twitter:data1"),"joined":meta("twitter:data2"),
   "latest_status_ids":sorted(set(re.findall(r'/status/(\d{15,})',page)),reverse=True)[:5]}}
print(json.dumps(out,indent=1,ensure_ascii=False))
PY
