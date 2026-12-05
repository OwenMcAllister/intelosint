# Credentials (optional, all free)

Paste values into `.env` in this folder (copy `.env.example`; `.env` is gitignored and never committed).
The collector uses the sanctioned API for a platform when its key is present and the verified
credential-free route otherwise, so the loop runs either way. Keys you add later are picked up on the next run.

| Variable | Where to get it | What it unlocks |
|---|---|---|
| `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | Log in at https://dev.twitch.tv/console/apps (needs a Twitch account with 2FA) → Register Your Application → name anything, OAuth Redirect URL `http://localhost`, category "Analytics Tool" → Create → Manage → copy Client ID, click New Secret and copy it. | Helix (sanctioned) for bio, exact followers, created date, partner flag, latest videos. Page JSON-LD / GQL is then used only for About-panel links. |
| `YOUTUBE_API_KEY` | https://console.cloud.google.com → new project → APIs & Services → Enable "YouTube Data API v3" → Credentials → Create credentials → API key. No billing needed (10,000 units/day). | Data API (sanctioned) for subscriber/video/view counts, description, published date, thumbnails. About-page links still come from the public About HTML. |
| `TELEGRAM_BOT_TOKEN` | In Telegram, open `@BotFather` → `/newbot` → follow prompts → copy the token (`123456:ABC-...`). Needs a Telegram account on a phone number; the bot never messages anyone. | Bot API `getChat` / `getChatMemberCount` (sanctioned) for channel id, title, description, exact member count. t.me preview pages remain the source for verified badge, avatar and posts. |

Not used (owner decided against for now): X API pay-per-use, Apify, Meta Graph API.
Never put personal account cookies or passwords anywhere in this repo.
