#!/bin/bash
# usage: fetch.sh outfile url
UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
curl -sS -L -A "$UA" -H 'Accept-Language: en-US,en;q=0.9' -b 'CONSENT=YES+1; SOCS=CAI' --max-time 40 -o "$1" -w "$1 %{http_code} %{url_effective}\n" "$2" 2>&1
