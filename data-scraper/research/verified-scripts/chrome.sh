#!/bin/bash
# usage: chrome.sh outfile url
timeout 90 google-chrome --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage --window-size=1280,2400 --lang=en-US \
  --user-agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' \
  --virtual-time-budget=15000 --run-all-compositor-stages-before-draw --dump-dom "$2" > "$1" 2>/tmp/osint-verify/chrome_err.log
echo "$1 bytes=$(wc -c < "$1")"
