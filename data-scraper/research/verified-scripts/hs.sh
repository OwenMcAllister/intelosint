#!/bin/bash
# usage: hs.sh outfile url  -- playwright headless shell dump-dom
B=/root/.cache/ms-playwright/chromium_headless_shell-1194/chrome-linux/headless_shell
[ -x "$B" ] || B=/root/.cache/ms-playwright/chromium-1194/chrome-linux/chrome
timeout 75 "$B" --headless --no-sandbox --disable-gpu --disable-dev-shm-usage --window-size=1280,2400 --lang=en-US --hide-scrollbars \
  --user-agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' \
  --virtual-time-budget=12000 --timeout=45000 --dump-dom "$2" > "$1" 2>>/tmp/osint-verify/hs_err.log
echo "$1 bytes=$(wc -c < "$1") rc=$?"
