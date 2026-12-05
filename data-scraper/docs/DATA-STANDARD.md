# Data standard — definition of done

Read this before writing or judging any collector code. Ground truth for people and handles is `targets.yaml`
(validator-owned). The scorer `loop/score.py` is the executable form of this document.

## 1. What a finished profile cell looks like

One `profile` row per `(platform, handle_normalized)`. "Fetch cells" are the targets.yaml profiles without `leaf: true`.

Required for every fetched cell: `display_name`, `canonical_url`, `raw_json` (the untouched source payload, not `{}`),
`source_method` (enum below), `source_url` (the URL actually fetched), `http_status`, `fetched_at` (ISO-8601 UTC),
`raw_blob_path` (gzipped raw response, committed), and when the platform shows an avatar: `avatar_url`, `avatar_path`
(cached bytes under `data/avatars/`), `avatar_sha256`, `avatar_phash` (64-bit perceptual hash, hex, `imagehash.phash`).

Per platform, additionally required (`posts` = at least one row in `post` for the profile):

| platform | required beyond the common set |
|---|---|
| x | platform_user_id (rest_id), bio, follower_count, following_count, post_count, verified, account_created_at, posts |
| instagram | platform_user_id, bio (via Threads or Wayback when the embed lacks it), follower_count, post_count, verified, posts |
| twitch | platform_user_id, bio, follower_count, verified (partner=1), verified_type (partner/affiliate/none), account_created_at, posts (latest VODs) |
| telegram | bio (description), follower_count (subscribers), verified, account_created_at (first-post proxy via `t.me/s/<ch>?before=2`, `account_created_src='first_post_proxy'`), posts |
| youtube | platform_user_id (UC…), bio, follower_count (subscribers), post_count (videos), verified, account_created_at (joined), posts |
| tiktok | platform_user_id, bio (signature), follower_count, following_count, post_count, verified, account_created_at (createTime) |
| kick | platform_user_id, bio, follower_count, verified |
| github / bluesky / mastodon | platform_user_id, bio, follower_count, account_created_at (+ posts for bluesky, mastodon) |
| website / linktree / taplink | declared_links_json (every outbound social/profile link on the page) |

Nullable by nature (do not invent): `location`, `website_url`, `banner_url`, `pinned_*`, `account_created_at` for Instagram.
Abbreviated counts ("1.1M") go in `follower_count` with `follower_count_exact = 0`.

Leaf nodes (`leaf: true` in targets: Facebook, VK, Snapchat, Kwai, Truth Social, Gettr, LinkedIn, BiP, NSosyal, Discord invites,
plain websites not marked hub): one `profile` row with `visibility='not_collected'`, `source_method='declared_only'`,
`raw_json='{}'`, `source_url` = the declaring page, `canonical_url` = the declared URL. Never fetched.

## 2. What a finished edge looks like

One `link` row per (from_profile, to_url, edge_type). A **declared** edge (`edge_type` in platform_verified_link,
self_declared_website_field, self_declared_bio_url, about_panel, linktree, hub_website, post_link) must have:

- `evidence_url`: the page the declaration was read from, which the *from* profile controls (its own page, its API
  response, or a Wayback snapshot of it).
- `evidence_snippet`: ≤ 500 chars copied **verbatim** from the raw file (the anchor/JSON fragment containing the URL).
- `evidence_raw_path`: the gzipped raw file that contains that snippet. The scorer gunzips it and checks the snippet and
  the target handle are literally present. No raw file, no credit. When the page only shows a shortcut (vrlmv.com, t.co,
  go.*), save the redirect hop as its own raw record (`data/raw/redirects/<host>-<code>.txt.gz` holding the request URL,
  status and `Location:` header) and reference both files joined with `;`: `page.gz;redirect.gz`. The target handle is then
  found in the redirect record.
- `to_url` with redirectors expanded (t.co, vrlmv.co, go.*, bit.ly, linktr.ee/… stays): follow ≤ 5 hops with HEAD/GET,
  store the chain in `redirect_chain_json`. `to_platform` and `to_handle_normalized` parsed from the final URL.
- `to_profile_id` set when the target profile row exists (also for leaf rows).
- `confidence` inside the band for its type (below). Leaf profiles never declare anything.

The expected declared edges are listed in `targets.yaml`. Rediscover them by parsing the evidence page; a row whose
snippet is not in the raw file scores half, and the validator rejects it.

Derived (heuristic) edges are computed from the database, never from targets.yaml: `same_handle` (identical
`handle_normalized` across platforms, two fetched profiles of the same person), `same_display_name` (identical after Unicode
NFKC + casefold + whitespace collapse), `same_avatar_phash` (Hamming distance ≤ 8), `same_external_url` (same expanded
`website_url`). They need `evidence_snippet` = the two compared values, `evidence_url` = the from profile's canonical_url.

| edge_type | confidence | typical field |
|---|---|---|
| platform_verified_link | 0.90–1.00 | Mastodon fields.verified_at, Bluesky DNS handle, Threads bio_links.is_verified |
| about_panel | 0.70–0.95 (default 0.85) | Twitch panels[].linkURL / JSON-LD sameAs; YouTube aboutChannelViewModel.links |
| self_declared_website_field | 0.70–0.95 (0.85) | X url entity expanded, TikTok bioLink, GitHub blog, Kick socials |
| self_declared_bio_url | 0.60–0.90 (0.80) | URL/@handle inside free-text bio or channel description |
| hub_website | 0.60–0.90 (0.80) | footer/social row of a hub site that a profile's website field points to |
| linktree | 0.60–0.85 (0.75) | Linktree/Taplink item |
| post_link | 0.40–0.70 (0.60) | same outbound URL in ≥ 3 of the last 20 posts, or the pinned post |
| same_external_url | ≤ 0.60 (0.50) | derived |
| same_avatar_phash | ≤ 0.50 (0.40) | derived |
| same_handle | ≤ 0.40 (0.30) | derived |
| same_display_name | ≤ 0.30 (0.20) | derived |

## 3. Routes per platform (hybrid posture, decided by the owner 2026-12-01)

Sanctioned route when its key exists in `.env`; otherwise the verified credential-free route. Details, exact commands and
every dead route are in `research/platform-feasibility-2026-11-30.md` §2–§3; working scripts in `research/verified-scripts/`.

| platform | with key in .env | without key (verified 2026-11-30) | links come from |
|---|---|---|---|
| twitch | Helix `GET /helix/users`, `/helix/channels`, `/helix/channels/followers` (total), `/helix/videos` with an app token (`twitch_helix`) | logged-out `GET https://www.twitch.tv/<login>` → JSON-LD ProfilePage (`twitch_jsonld`) | JSON-LD `sameAs` + one unauthenticated GQL `POST https://gql.twitch.tv/gql` (Client-Id `kimne78kx3ncx6brgo4mv6wki5h1ko`) for `panels[].linkURL`, `createdAt`, `roles.isPartner` (`twitch_gql_public`) |
| telegram | Bot API `getChat`, `getChatMemberCount` (`tg_bot_api`) for id/title/description/count | `GET https://t.me/<handle>` (`tme_preview`) | description anchors; `GET https://t.me/s/<handle>` (`tme_feed`) for the last 20 posts, outbound links, `?before=2` first-post date |
| x | (none configured) | `GET https://x.com/<handle>` with a Chrome UA → SSR meta/DOM + `gt=` guest cookie (`x_ssr_html`), then `GET https://api.x.com/graphql/G3KGOASz96M-Qu0nwmGXNg/UserByScreenName` with the public web bearer (`x_guest_graphql`). **One page fetch per handle per run; never retry a 4xx.** | `entities.url.urls[].expanded_url` (website field), `entities.description.urls`, pinned/latest statuses |
| instagram | (none configured) | `GET https://www.instagram.com/<handle>/embed/` with browser headers (`ig_embed`) for counts/verified/avatar/6 posts; `GET https://www.threads.com/@<handle>` (`threads_html`) for bio + bio_links; newest Wayback capture with inline `xig_user_by_username` JSON (`ig_wayback_inline_json`) as fallback. **Never fetch instagram.com profile HTML, `?__a=1`, `web_profile_info`, GraphQL or i.instagram.com.** | bio_links[], biography |
| youtube | Data API `channels.list?forHandle=` (`yt_data_api`) for counts/description/publishedAt/thumbnails | `yt-dlp -J --flat-playlist` (`yt_dlp`) for verified flag + latest upload | `GET https://www.youtube.com/@<handle>/about` with Chrome UA + cookie `SOCS=CAI` → `ytInitialData … aboutChannelViewModel.links` (`yt_about_html`) |
| tiktok | (none) | `GET https://www.tiktok.com/@<handle>` Chrome UA → `__UNIVERSAL_DATA_FOR_REHYDRATION__` `webapp.user-detail` (`tiktok_html`) | `bioLink.link`, signature |
| kick | (none) | `GET https://kick.com/api/v2/channels/<slug>` (`kick_api_v2`) | `user.instagram/twitter/youtube/tiktok/facebook/discord` |
| github / bluesky / mastodon | n/a (no targets yet) | `github_rest` `/users/{login}` + `/social_accounts`; `bsky_appview` `app.bsky.actor.getProfile` + DNS `_atproto`; `mastodon_rest` `/api/v1/accounts/lookup` | social_accounts[], DID alsoKnownAs, fields[].verified_at |
| website (hub) | n/a | single `GET` of the site root (`hub_website_html`); if it returns 403/blocked, the Wayback snapshot given in targets.yaml (`wayback_snapshot`) | footer / social-row anchors |
| linktree / taplink | n/a | one `GET https://linktr.ee/<user>` with a Firefox UA → `__NEXT_DATA__` (`linktree_nextdata`); Taplink plain HTML (`taplink_html`). linktr.ee robots.txt disallows crawling: fetch once, then always parse the cached file. | links[], socialLinks[] |

Cache-first: before any fetch, look up `data/raw/index.jsonl` (one line per fetch: `{url, path, fetched_at, status, source_method}`);
if the same URL was fetched < 7 days ago with status 200, parse that file and log the request with `from_cache: true`.
`--refresh` (validator-requested only) bypasses the cache.

## 4. Network rules (hard; the validator audits the request log)

- Public GET/HEAD only. POST only to `gql.twitch.tv`, `id.twitch.tv`, `oauth2.googleapis.com`.
- No logins, no authentication cookies, no cookies copied from a browser profile, no proxies, no CAPTCHA solving, no account
  creation. Cookies a server sets in the same session may be sent back. The non-authenticating consent cookie
  `SOCS=CAI` (plus `CONSENT=YES+cb` if the consent redirect persists) MAY be sent to youtube.com, as §3 says; follow the
  consent redirect once. Nothing else may be pre-set.
- ≤ 1 request per second per host (sleep ≥ 1.1 s between requests to the same host). One fetch per URL per run.
- A 401/403/429 or a login redirect ends that HOST for the run, not the platform: skip the remaining fetches to that host,
  record the field it would have supplied as unavailable (or `visibility='login_walled'` when it was the primary route), and
  keep collecting the other hosts and the fallback route (e.g. an Instagram run keeps fetching `/embed/` pages and Wayback
  captures after threads.com redirects to login). Write a `blocked` note only when the primary route of a platform is
  walled for every target. No retries, no UA rotation.
- UA: `COMP426-OSINT-PoC/0.1 (UNC student project; public metadata only)` for APIs; the Chrome/Firefox UA the verified script
  uses for page routes (that is what was tested).
- Every request (including cache hits) is appended to `data/requests/<run_id>.jsonl`:
  `{"ts": "2026-12-01T03:04:05.123Z", "run_id": 7, "method": "GET", "url": "...", "host": "...", "status": 200, "bytes": 12345,
    "elapsed_ms": 410, "source_method": "tme_preview", "ua_class": "browser|api", "from_cache": false}`.
- Only handles in `targets.yaml`. Never add a person or a handle. Never fetch a private individual.

## 5. Normalisation

`handle_normalized`: lowercase; strip scheme, `www.`, leading `@`, trailing `/`. YouTube: strip `channel/`, `user/`, `c/`, `@`.
LinkedIn: strip `in/`, `company/`. Telegram: strip `t.me/`, `s/`. Linktree: strip `linktr.ee/`. Discord: the invite code.
Website: the bare domain. Taplink: `host/path`. `loop/score.py::norm_handle` is the reference implementation.
File-safe handle for paths: `re.sub(r'[^a-z0-9._-]+', '_', handle_normalized)`.

Raw blobs: `data/raw/<platform>/<handle_safe>/<YYYYMMDDTHHMMSSZ>-<source_method>.<html|json|txt>.gz`.
Avatars: `data/avatars/<platform>-<handle_safe>.<jpg|png|webp>`. Posts: latest 5 per profile; `text` NULL when the target
says `store_post_text: false`.

## 6. Export: `export/graph.json`

```json
{"generated_at": "ISO", "people": [{"id": "s1mple", "name": "...", "category": "esports", "difficulty": "medium_handles_differ"}],
 "nodes": [{"id": "twitch:s1mple", "person": "s1mple", "platform": "twitch", "handle": "s1mple", "display_name": "...",
            "url": "https://www.twitch.tv/s1mple", "avatar": "data/avatars/twitch-s1mple.jpg", "followers": 123, "verified": true,
            "verified_type": "partner", "created_at": "...", "bio": "...", "visibility": "public", "account_kind": "personal",
            "fetched_at": "...", "source_method": "twitch_jsonld+twitch_gql_public"}],
 "edges": [{"source": "twitch:s1mple", "target": "telegram:s1mplegod123", "type": "about_panel", "confidence": 0.85,
            "reciprocal": false, "heuristic": false, "evidence_url": "...", "evidence_snippet": "..."}]}
```
Node id = `platform:handle_normalized`. Leaf nodes are included with `visibility: "not_collected"`. Heuristic edges carry
`heuristic: true` so the UI can draw them dashed. Reciprocal pairs (view `link_bidirectional`) set `reciprocal: true`.

## 7. Score (what the loop optimises)

`score = 0.6 × coverage + 0.4 × edge_recall` — see the docstring of `loop/score.py`. Core platforms (x, instagram, twitch,
telegram) weigh 1.0, other fetch platforms 0.5. The validator's *adjusted* score (mismatching cells and bad edges zeroed)
is the number that counts; the collector's own run of `score.py` is the raw score. Stop at adjusted ≥ 0.90 or a plateau.

## 8. Cyber cohort (added 2026-12-02): officially attributed actors, reformed hackers, groups

Purpose: show the same graph for people and groups known for computer crime, in the style of public threat-intelligence
references. The rule that makes this safe is the same one the rest of the project uses, made stricter: **we record only
what an official primary source or the subject's own page states. We never infer who is behind a pseudonym.**

Cohorts (`person.cohort`, copied verbatim from `targets.yaml`):

| cohort | who | how nodes are linked |
|---|---|---|
| `cyber_attributed` | individuals charged, convicted or sanctioned, whose aliases a government source publishes | an `official_record` node (the government page) declares each alias and any handle it prints, with `official_attribution` edges |
| `cyber_reformed` | people with a past conviction who are public figures today and discuss it themselves | self-declared links, exactly like the public-figure cohort; an `official_record` node when one exists |
| `cyber_group` | hacktivist / cybercrime groups with official public channels | the group's own cross-links, or an `official_record` (CISA / OFAC / DOJ page) naming the channel. Group accounts only: members are out of scope |

New node kinds:
- `platform='official_record'`: the primary-source page. Target gives `handle` (a slug) and `url`. Fetch it **once** like a hub
  site (`source_method='official_record_html'`; if the live page returns 403 use the Wayback URL given in the target,
  `source_method='wayback_snapshot'`). `display_name` = page title, `account_kind='official_record'`, `declared_links_json` =
  every alias/handle from the target that is literally present in the page text. No avatar.
- `platform='alias'`: a published alias. Leaf row (`visibility='not_collected'`, `source_method='declared_only'`,
  `canonical_url='alias:<alias>'`, `source_url` = the official record URL). Never searched for, never fetched.

New edge type `official_attribution` (confidence 0.85–1.00, default 0.95): from the `official_record` profile to an alias
leaf (`to_url='alias:<alias>'`, `to_platform='alias'`) or to an account the record prints by handle. `evidence_snippet` is
the sentence of the record containing the alias, copied verbatim; `evidence_raw_path` is the saved record. The scorer
checks the alias is literally in that file.

Person fields: `cohort`, `legal_status`, `legal_status_summary`, `legal_status_as_of`, `legal_status_source_url`,
`aliases_json` are copied **verbatim** from `targets.yaml`. Never derive, upgrade or reword a status ("indicted" is not
"convicted"). Public-figure people keep `legal_status` NULL. The validator rejects any difference.

Hard limits for this cohort (in addition to §4):
- Fetch only the URLs and handles listed in `targets.yaml`. Never search for an alias on any platform, never follow links
  out of a channel, never fetch criminal forums, onion services, leak sites, paste sites or dox pages.
- No derived (heuristic) edges to or from `alias` or `official_record` nodes. Derived edges between a cyber subject's own
  fetched accounts follow the normal rules.
- Posts: for `cyber_attributed` and `cyber_group` store post id, URL, date and view count only: `text` NULL,
  `outbound_urls_json` NULL, no `post_link` edges (channel posts can carry victim data or leak links).
- Never store addresses, relatives, dates of birth, contact details or photos from an official record; only the fields above.
- Export: every node and person of these cohorts carries `cohort`, `legal_status`, `legal_status_summary`,
  `legal_status_as_of`, `legal_status_source_url` and `aliases`, so the UI can show "indicted, not convicted" with its source.

Existing databases: apply `db/migrations/002_cyber_cohort.sql` once (adds the person columns and the new edge type).

Clarifications (2026-12-02, after the first cyber pass):
- Avatars: for cyber-cohort accounts store `avatar_url` only. Do not download or hash the image (`avatar_path`,
  `avatar_sha256`, `avatar_phash` stay NULL; no `same_avatar_phash` edges). The scorer does not require them here.
- Official-record raw file: save the page's full article text (the fetched HTML, or its extracted main-content text), not
  a keyword excerpt, so the alias sentences are verifiable in context. An FBI wanted page's physical-description block may
  be dropped. The field restrictions above apply to database columns, not to this evidence file.
- A Wayback 429 is a rate limit, not a block: skip that URL for the run and fetch it once in the next run.
- Mastodon's public REST route (`https://<instance>/api/v1/accounts/lookup?acct=<user>` and `/api/v1/accounts/<id>/statuses`)
  is allowed and is the required source for `platform_user_id`, `follower_count`, `account_created_at` and posts.
- A same-site redirect (301/308 to the same host) on a listed hub URL may be followed once.
- Hub pages sometimes declare a handle as text rather than a link ("Twitter: @example", "@example@mastodon.social" in an
  X bio). When the label or the handle syntax names the platform unambiguously and the handle is a listed target profile of
  the same subject, record the edge with that text as the verbatim snippet.

## 9. Export into the intelosint app (added 2026-12-03)

`python -m collector export-intelosint [--out dist/intelosint] [--handle-mode qualified|raw]` writes our data in the
shape of our teammate's deployed Supabase tables. `collector/intelosint.py` is the implementation,
`db/intelosint/deployed_schema.sql` our reconstruction of his tables, and `loop/validate_intelosint.py` the check: it
loads the export into a throwaway Postgres and compares it with SQLite using its own SQL. The export reads SQLite
only, and its output depends only on the database and the cached avatars (no clock), so the same database gives the
same bytes.

### 9.1 What migrations 003 and 004 add

Apply `db/migrations/003_intelosint.sql` and `004_intelosint_evidence.sql` once with
`.venv/bin/python loop/apply_enrichment.py` (it checks first, so running it again does nothing). Only
`loop/apply_enrichment.py` writes these fields; it checks every entry of a file and writes nothing if one fails. The
reviewed input files are `data/enrichment/{motivation,pgp,youtube_dates,notes}.json`, the evidence they point at is
under `data/raw/intelosint/`.

| field | meaning | rule |
|---|---|---|
| `person.motivation` | `financial`, `espionage`, `hacktivism` or `unknown` (default) | Cyber cohorts only. Anything but `unknown` needs the four fields below. Never inferred. |
| `person.motivation_basis` | `official_adjudicated` (a court found it), `official_statement` (a government page says it), `self_described` (the subject says it) | |
| `person.motivation_quote`, `person.motivation_source_url` | the sentence that states the motivation, verbatim, and the page it is on | Section 8 sources only: official primary sources or a page the subject controls. |
| `person.motivation_raw_path` (004) | the saved copy of that page | The quote must be in the text of this file: gunzipped when the file is gzip, tags stripped, character references decoded, white space collapsed. The loader refuses a quote that is not; a motivation whose quote cannot be shown this way goes back to `unknown`. |
| `person.updated_at` | time of the last change | The loader sets it when `motivation`, its basis, quote or source change (not when only `motivation_raw_path` is added). It is the only column that existed before the migrations and that the loader writes; the export reads it as `threat_actors.updated_at`. |
| `post.posted_at_src` | where a date that was filled in later came from (e.g. `rss_published`); NULL when the date came with the post | Only YouTube posts whose `posted_at` was NULL are filled. A stored date is never overwritten. |
| `pgp_key` | `fingerprint` (uppercase hex, no spaces, unique), `armored_key`, `source_url`, `raw_path`, `fetched_at` | When `armored_key` is given, the loader recomputes its fingerprint and refuses a mismatch. |
| `profile_pgp_key` | which profile shows which key: `proof` (`posted_on_profile`, `signed_message`, `keyserver_only`), `proof_url`, `evidence_snippet` | Never for `official_record` or `alias` rows. `keyserver_only` is refused for cyber cohorts (no keyserver lookups; a keyserver entry is not a page the subject controls). |
| `profile_pgp_key.evidence_raw_path` (004) | the saved copy of `proof_url` | Required. It must hold `evidence_snippet` literally and show the key: its fingerprint, its last 16 hexadecimal digits (the 64-bit key id) or the key block. |
| `profile_pgp_key.profile_link_raw_path`, `profile_link_snippet` (004) | a saved page of this very profile and the passage of it that links to `proof_url` | Required when `proof_url` is on a host that is none of the subject's profiles (a key on keybase.io attached to an X account), refused otherwise. Without it nothing shows that the subject controls the proof page. |
| `profile_note` (004) | one row per profile: `kind` (`attribution`: why the account is listed for the subject; `caveat`: a warning that belongs with the row) and `note` | The note must be literally inside a `note` of the same subject in `targets.yaml`; nothing is written from memory. The export prints it in `personas.notes`. |

The scorer and the loop validator do not read these fields; the score is the same before and after the migrations.

### 9.2 Files

`01_threat_actors.sql` holds every subject of a `cyber_*` cohort with everything under it, `02_public_figures.sql`
every `public_figure` subject. A link between a cyber-cohort profile and a public-figure profile stops the export,
so the two files never depend on each other. Each file is one `BEGIN … COMMIT`; rows are written in the order
`threat_actors`, `personas`, `pgp_keys`, `persona_pgp_keys`, `persona_links`, `messages`, each as
`INSERT … AS t … ON CONFLICT (primary key) DO UPDATE SET` every other column `WHERE` the row differs from ours in a
column other than `updated_at`. A second load therefore writes nothing: no new row version, and an `updated_at`
trigger of the target does not fire (triggers are not in the dump). `updated_at` is left out of the comparison
because such a trigger may own it; it is still written together with the rest when another column differs. String
literals are plain SQL (single quotes doubled, NUL removed). Every exported text has LF line endings (CRLF and a lone
CR in a source value become LF; `manifest.stats.line_endings` names the values), so the SQL files contain no carriage
return and every way of delivering them stores the same text. The files themselves must be loaded without converting
their line endings. Beside them: `91_teardown_threat_actors.sql` and
`92_teardown_public_figures.sql` (the undo of each load file, section 9.5), `avatars/{persona_id}/{sha256}.{ext}`,
`avatar_objects.txt` (those object paths, one per line), `upload_avatars.mjs` (untested against a live project),
`rows.json` (the same rows), `manifest.json` (row counts, SHA-256 of each SQL file, `stats`: what each rule of 9.4 did,
every skipped source row with its reason, notes) and a `README.md` for the teammate (section 9.6). Every text is built
before the first file is written; when a rule cannot be met the export stops and writes nothing.

### 9.3 Ids

`NS = uuid5(NAMESPACE_URL, 'https://github.com/OwenMcAllister/intelosint')`. Every id is `uuid5(NS, key)`:

| row | key |
|---|---|
| actor | `actor:<slug>` |
| persona | `persona:<platform>:<handle_normalized>` |
| link | `link:<source persona id>:<target persona id>:<link_type>` |
| cross-actor record mention | `relation:<source persona id>:<target persona id>` |
| message | `message:<persona id>:<platform_post_id>` |
| PGP key | `pgp:<fingerprint>` |

### 9.4 Columns

**threat_actors** (one per `person`): `name` = `display_name`; `aliases` = `aliases_json` as `text[]`; `motivation`;
`created_at` from the person row; `updated_at` = `person.updated_at`, or `created_at` when that is NULL (his API type
declares `updated_at` as always present; it is never exported NULL). `summary`:

- cyber cohorts: `Cohort: <cohort>. Legal status: <legal_status> (as of <legal_status_as_of>). <legal_status_summary>
  Source: <legal_status_source_url>`. `legal_status` and `legal_status_summary` are copied, never reworded. When
  `legal_status_as_of` is NULL (the source gives no date) the bracket is left out; a date is never filled in.
- when the motivation is not `unknown`, one sentence follows that says who states it, by `motivation_basis`:

  | `motivation_basis` | sentence appended to the summary | allowed when |
  |---|---|---|
  | `official_adjudicated` | ` Motivation: <value>, stated in an official record of a plea, conviction or sentencing: "<quote>" Source: <url>` | `legal_status` is `convicted` or `pleaded_guilty` |
  | `official_statement` | ` Motivation: <value>, alleged by the government and not adjudicated: "<quote>" Source: <url>` | `legal_status` is neither of those two |
  | `self_described` | ` Motivation: <value>, by the group's own description: "<quote>" Source: <url>` | cohort `cyber_group` (the sentence says "the group") |

  `<quote>` is `motivation_quote` verbatim, `<url>` is `motivation_source_url`. The export stops when a motivation
  other than `unknown` lacks basis, quote or source, when the basis is not allowed for the row (an allegation is never
  worded as adjudicated, and a plea or conviction is never worded as "not adjudicated"), or when a public figure has
  a motivation.
- public figures: `Public figure (<category>). Not a threat actor: included as a benchmark subject for cross-platform
  account linking.` followed by ` All linked accounts are self-declared by the subject.` when the subject has one
  account, or when a declared link of the export (`profile_cross_link`) touches every one of its accounts. Otherwise
  the summary names the others: ` Linked accounts are self-declared by the subject, except <handles>: this export
  holds no declaration for it|them, and any link to it|them is a heuristic match.`

**personas** (one per `profile`, except `platform='official_record'`: those are government pages, not accounts):

| column | value |
|---|---|
| `platform` | display name: X, Instagram, YouTube, Telegram, Twitch, TikTok, Website, Facebook, Discord, VK, LinkedIn, Bluesky, Kick, Linktree, Mastodon, Taplink, BiP, GETTR, GitHub, Kwai, NSosyal, Snapchat, Truth Social; `alias` becomes "Official-record alias". A platform without a display name stops the export. |
| `handle` | `<platform key>:<handle, case preserved>`, e.g. `instagram:s1mpleO`, `twitch:s1mple`. The deployed table makes `handle` unique on its own and our handles repeat across platforms. `--handle-mode raw` writes the bare handle; that export only loads where the rule is unique (platform, handle). A LinkedIn handle stored with the `in/` or `company/` part of its URL is written without it (section 5 strips it for `handle_normalized` too). |
| `actor_id` | always set |
| `profile_url` | `canonical_url`; NULL for alias rows. For a `not_collected` row the only thing we know is the declaration, and section 1 defines its `canonical_url` as the declared URL: when no declared link to the row gives the stored URL (compared without scheme, `www.`, query, fragment, final slash and letter case; twitter.com = x.com), the `to_url` of the declared link with the highest confidence (then lowest `link_id`) is exported instead, and `manifest.stats.personas.profile_url_from_declaration` lists the row. |
| `avatar_source_url` | `avatar_url` |
| `avatar_path`, `avatar_sha256` | `<persona id>/<sha256>.<ext>` and the hash, only when the cached file exists and its bytes hash to `avatar_sha256`; a missing or different file stops the export. Cyber cohorts have none (section 8). |
| `first_seen` | the UTC date of `account_created_at` when it is a timestamp with a time zone; otherwise the date as written |
| `last_seen` | date part of `fetched_at` when `visibility='public'` and the row was read from the live site. NULL when `source_url` or `source_method` contains `web.archive.org` or `wayback` (case-insensitive): an archive copy does not show that the account existed on the day we fetched it. This includes rows where only part of the data came from an archive (`ig_embed+ig_wayback_inline_json`). NULL for every other visibility. |
| `created_at`, `updated_at` | `fetched_at` |
| `notes` | `Key: value` lines for the values that exist, in this order: Display name, Bio, Followers, Verified (yes/no and `verified_type`), Location, Website, Account kind, Account created (value and `account_created_src`), Platform user id, Avatar perceptual hash, PGP key (one line per key), Collection (`visibility; source_method; fetched <fetched_at>`), Attribution or Caveat. For `not_collected` rows that are not aliases the Collection line is exactly `Collection: declared by the subject on another page; profile data not collected.` (it does not say "not fetched": one such row has a fetched page). |

Rules for the notes:

- **Several lines.** A value of several lines continues on lines indented by two spaces (also an empty line), so a
  line that starts at the margin is always one of our keys and a bio cannot imitate a `Collection:` or `Verified:`
  line. To read a value back, drop the two spaces.
- **Followers** ends with ` (approximate)` when `follower_count_exact=0`, and also when the saved payload shows that
  a count flagged exact is rounded: for TikTok, `raw_json.statsV2.followerCount` differs from `follower_count` (the
  collector stores the rounded `stats.followerCount`). The stored number is exported unchanged.
- **PGP key**: `<fingerprint>; proof <proof> at <proof_url>[ (this profile links to that page)]; <expiry>`. The
  bracket is there when `profile_link_raw_path` is set. `<expiry>` is read from the key block: the key-expiration
  subpacket of the newest self-signature on the primary key or a user id (RFC 4880 5.2.3.6; signatures are read, not
  verified): `the key states no expiry date`, `the key states that it expires on <date>`, or `the key states that it
  expired on <date>, before we fetched it on <date>` when the expiry is earlier than the key's `fetched_at`. The
  comparison uses `fetched_at`, not the clock. A key block that cannot be read this way stops the export. The same
  dates are in `manifest.stats.pgp` and in the README, because the target has no column for them.
- **Attribution / Caveat** come from `profile_note`: `Caveat: our target list notes: "<note>"`,
  `Attribution: our target list notes: "<note>"`, and for an account that no declared link of the export touches
  `Attribution: no link in this export declares this account. Our target list notes: "<note>"`. A cyber-cohort
  account (not an alias) that no declared link touches and that has no attribution note stops the export: nothing in
  the target would say why the account belongs to the subject (section 8). The note is our own, not saved evidence,
  and the README says so.

Contact details in the lines the subject wrote: `Display name`, `Bio`, `Location` and `Website`. E-mail addresses and
phone-like digit runs are replaced by `[contact removed]`; nothing else in these lines, and no other line of the
notes, is changed. `manifest.json` (`stats.contacts`) counts the lines and personas changed and names them, without
the removed text.

- e-mail address: `name@host.tld`, also spelled `name(at)host(dot)tld` or `name [at] host.tld` (round, square, curly
  or angle brackets around `at` and `dot`). Not one: an address written with a leading `@` (`@user@server`), which is
  a fediverse handle, an account and not a mailbox. Written without the leading `@` it has the shape of a mailbox
  and is removed.
- phone-like run: 7 or more decimal digits of any script (also Arabic-Indic, Persian, full-width), each next digit
  after at most three of space (also no-break and thin space), dot or dash, with an optional leading `+` (or
  full-width `＋`) and bracketed groups such as `(495)`. The run must not touch a letter, a digit or `_`, and must
  not follow `@`; it may follow `%2B`, the URL-encoded plus sign. Other long numbers that look like this (a
  registration number, `2019-2024`) are removed too, on purpose.
- a run inside a web address (`https://…`, `www.…`, `host.tld/…`) is part of the link and stays, e.g. a `vk.com/id…`
  profile or a trade link. Exception: address forms that carry a phone number (`wa.me/<n>`, `t.me/+<n>`, `phone=<n>`,
  `number=<n>`, `tel=<n>`, also with `%2B` before the number) are redacted. A web address ends at white space: a run
  that starts inside an address and continues after it (`…/shop-24 8-800-…`) is split there, and the part after the
  address is judged on its own.
- message excerpts are not redacted: they are the subject's public posts and stay verbatim (only truncated).

Alias rows get, instead of the Collection line, `Alias printed in an official record.` followed by the
`evidence_snippet` (verbatim) and `evidence_url` of each `official_attribution` link that names the alias. An alias is
never described as declared by the subject, and an alias without such a link stops the export.

**persona_links** from the SQLite `link` table: links from or to an `official_record` or `alias` profile are left out (their evidence is in the alias
notes and the actor summary), and so are self-loops. `link_type` is `profile_cross_link` for declared edges
(platform_verified_link, self_declared_website_field, self_declared_bio_url, about_panel, linktree, hub_website,
post_link) and `other` for heuristic ones (same_handle, same_display_name, same_avatar_phash). Any other edge type
with rows stops the export. Our rows are merged to one per (source, target, link_type), direction kept. `rationale`
has one part per merged row, highest confidence first, then lowest `link_id`, joined with ` | `:
`Declared (<edge_type>, field <evidence_field>, confidence <c>): <evidence_snippet>` or
`Heuristic match, not a declaration (<edge_type>, confidence <c>): <evidence_snippet>`. `evidence_url` is that of the
first part; `created_at` the earliest of the merged rows.

**Cross-actor mentions.** Migration 005 adds `actor_relation`. Run `loop/find_relations.py` to reconcile it with
cached official records of the three cyber cohorts. Each directed row identifies the record, its owner, and another
subject named in the normalized record text. Matching uses the full display name without a trailing parenthetical or
a listed alias, case-sensitive, at alphanumeric boundaries, with a five-character minimum. The longest match wins.
The evidence quotes the first sentence containing that term, or a contiguous clause or word-bounded excerpt with
ellipsis marks when the sentence exceeds 400 characters.

In the cyber export each mention becomes one `other` link between official-record alias personas. For the source,
prefer a handle equal to the full display name, then the first handle in binary sort order. For the target, prefer
the matched term before applying that same rule. Missing endpoints appear in the manifest as
`relation_endpoint_has_no_persona`. A duplicate directed pair of this type stops the export. The link carries the
record URL, the relation creation time, and this rationale verbatim:
`Named together in an official record; this is a connection between two different actors, not a claim that they are the same. The official record for <A display_name> names <B display_name>: "<evidence_snippet>"`.

**messages** (one per `post` that has a date): `posted_at` = `post.posted_at`; for X posts without one, the time inside
the snowflake id (`(id >> 22) + 1288834974657` ms, UTC). A post with neither is skipped and listed in the manifest;
a date is never approximated. `excerpt` = `text`; when the text is longer than 500 UTF-16 code units (what
JavaScript's `String.length` counts: a character outside the basic plane counts twice), the longest beginning of at
most 499 units that does not split a character, and `…`. So an excerpt is never longer than 500 units, and never
longer than 500 characters either. NULL when we store no text: by rule for `cyber_attributed` and `cyber_group`
(section 8), and wherever the collector has none (`manifest.stats.messages.excerpt_empty` counts both per platform).
`is_pgp_signed` = false, `signing_key_id` = NULL. `created_at` = `fetched_at`.
`metadata` = `platform` (our key), `platform_post_id`, `source_method`, `fetched_at`, `posted_at_source` (`platform`,
`snowflake`, or `post.posted_at_src`, e.g. `rss_published`), `view_count` when known, `text_kind: "title"` for Twitch
and YouTube, `truncated: true` and `full_length` (characters of the whole text) when the text was cut, and `is_pinned: true` when
`post.platform_post_id` equals its profile's `pinned_post_id` (the key is left out otherwise; `post.is_pinned` is not
used). Every post that is not exported is listed in `manifest.json` under `skipped` with its reason.

**pgp_keys**, **persona_pgp_keys**: from `pgp_key` and `profile_pgp_key`; `created_at` = the key's `fetched_at`. A key goes
into each file that has a persona using it. `fingerprint` must be 40 uppercase hexadecimal characters or the export
stops; `armored_key` is written byte for byte, final line break included.

### 9.5 Rows that are already there, and undo

The target is a live database that may hold rows we did not write.

- A load file writes only rows with our deterministic ids. It never updates or deletes another row.
- When a row of the target already has one of our actor names, handles or key fingerprints under another id, the file
  stops on that unique constraint (`threat_actors_name_key`, `personas_handle_key`, `pgp_keys_fingerprint_key`) and,
  being one transaction, leaves the database exactly as it was. We do not merge with, rename or overwrite such a row:
  the teammate decides. Such a row can also be our own, from an older export in which the row had another key.
- Loading again overwrites what was changed in our rows in the meantime (upsert on the primary key), and writes
  nothing to a row that still holds our values.
- **A newer export.** Ids are computed from the slug, from platform and `handle_normalized`, from the two ends and the
  type of a link, from the post id. A load file never deletes: a row whose key changed, or that is no longer exported
  (heuristic links are recomputed by `python -m collector export`), would stay in the target beside the new one, or
  the new file would stop on a unique constraint against it. The procedure is therefore: run the teardown files of
  the export that was loaded, then load the new files. The README says so in its short version.
- **`persona_links`.** The files rely on one row per (source, target, link_type) and no self-link, nothing stricter;
  one pair of personas can have a row per direction and per link type (`manifest.stats.links`). The dump cannot show
  a multi-column or expression uniqueness rule, and his API documents `409` "if that link exists". With a stricter
  rule a file stops as a whole and nothing is written. The README asks the teammate to run three catalog queries
  (constraints, indexes, triggers) before the first load; if the rule is per pair, the export needs a mode that
  merges to one row per pair (not written: we do not know the rule).

`91_teardown_threat_actors.sql` / `92_teardown_public_figures.sql` delete exactly the rows that the load file of the
same export inserts: one transaction, one `DO` block, rows found by id only, in the order `messages`,
`persona_links`, `persona_pgp_keys`, `personas`, `pgp_keys`, `threat_actors`.

- A `pgp_keys` row is deleted only when no `persona_pgp_keys` row and no `messages.signing_key_id` still refers to it
  (the other file's persona, or a row of his).
- Before the block, as a statement of its own, the file locks the seven tables it works on
  (`LOCK TABLE … IN SHARE ROW EXCLUSIVE MODE`: messages, persona_links, persona_pgp_keys, personas, pgp_keys,
  watchlist, threat_actors). A count cannot see a row that another session has inserted and not yet committed; with
  CASCADE / SET NULL foreign keys the `DELETE` would then wait for that session and delete or detach its row. The lock
  waits for writers in flight and holds new ones back until `COMMIT`; readers are not blocked. It is taken before the
  `DO` block so that the block's statements see everything committed, whatever the isolation level.
- After our own child rows are gone, the block counts rows that still point at ours: `messages`, `persona_links` and
  `persona_pgp_keys` on our personas, `personas` and `watchlist` on our actors. If there is one, it raises
  `comp426 teardown stopped and nothing was deleted: …` and the transaction rolls back. We do not know the ON DELETE
  actions of the deployed foreign keys (the dump does not show them). His documentation says CASCADE / SET NULL, and
  with those a plain `DELETE` would silently delete or detach his rows; without them it would fail with a
  foreign-key error. The check makes both cases behave the same and never touches a row we did not insert.
- Running a teardown twice, or without the load, deletes nothing.
- `avatar_objects.txt` lists the objects to remove from the `persona-avatars` bucket (all belong to file 02).

`db/intelosint/documented_on_delete.sql` adds the ON DELETE actions of his documentation to the reconstructed schema;
the validator runs the teardown checks with and without it.

### 9.6 README for the teammate, and what the validator proves

`dist/intelosint/README.md` is generated: what to run and in which order (`psql` command lines with a
`<connection string>` placeholder, or the Supabase SQL editor), how to upload the avatars, what a unique-constraint
failure means, how to undo, what to do before a newer export, every transformation of 9.4 with its reason, what is
not loaded, and optional schema changes (`unique (platform, handle)`, legal-status columns, `personas.metadata
jsonb`, a link confidence, the `watchlist` key, the foreign-key columns that default to a random UUID). Its short
version says what loading file 02 does in his app: the public figures become rows of the table named
`threat_actors` and are listed and searched as actors; and it asks for the catalog queries of 9.5. Every count in it
comes from the data (`manifest.stats`) or from a constant of the exporter; it makes no claim about limits of the SQL
editor, which we did not test.

`loop/validate_intelosint.py` has one check per rule, each computed with its own SQL on SQLite and Postgres and its
own copy of the rule (the exporter is only run, never imported):

| check | rule |
|---|---|
| `det` | the same database gives the same bytes; the SQL files are UTF-8 without a carriage return |
| `s1` | `deployed_schema.sql` equals the dump, which the validator holds as data: every column in order with type, NULL and default, primary keys, single-column UNIQUE, foreign keys, and no other constraint, index or trigger; the catalog queries of the README run; an INSERT that omits `messages.signing_key_id` fails its foreign key |
| `b`, `b2` | a second load changes no content and writes no row version (`xmin`, `ctid`), also with an `updated_at` trigger (BEFORE UPDATE, BEFORE INSERT OR UPDATE); an edited row of ours gets our values back; a row in which only `updated_at` differs is left alone |
| `r1` | `last_seen` NULL for archive copies, the fetch day for live public rows (all personas) |
| `r2`, `r2n`, `r2b` | the four lines the subject wrote: only e-mail addresses and phone-like runs were removed, none is left, fediverse handles and numbers inside web addresses are intact; no e-mail address in any other notes line, rationale or summary; a copy of the database with crafted texts (numbers after and inside web addresses, `%2B`, other digit scripts, spelled-out e-mail, a bio that imitates our lines, CR, emoji at the cut, a time zone) exports exactly as written in the validator; excerpts verbatim, at most 500 UTF-16 code units |
| `r3` | `threat_actors.updated_at` falls back to `created_at`, never NULL |
| `r4`, `r4n`, `r4e` | every summary equals the validator's rendering, "All linked accounts are self-declared" only where a declared link reaches every persona; copies of the database with one unsupported motivation each are refused and nothing is written; every motivation quote is in the text of its saved source page |
| `r5` | `is_pinned` on exactly the pinned posts |
| `r6`, `r6b`, `r6c` | every `notes` text equals the validator's rendering, line by line; handle, `profile_url` and `first_seen` of every persona; every cyber-cohort account is touched by a declared link or carries the Attribution line, the notes are literally in `targets.yaml`, and a copy without them is refused |
| `r7a`–`r7f` | teardown on top of hand-entered rows (an actor, personas, a link, a message, a key, a watchlist entry): `pg_dump` identical to before the load; one file without the other; a key somebody else uses stays; a foreign row pointing at ours stops it, with the foreign keys of the dump and with those of his documentation; `avatar_objects.txt`; `r7f`: the foreign row is inserted by another session whose transaction is still open when the teardown starts: the teardown waits on its lock, then stops, and the row is still there |
| `r8a`–`r8c` | a colliding name, handle or fingerprint fails the whole file, `pg_dump` identical before and after, with and without `ON_ERROR_STOP`; unrelated rows keep their `xmin`, `ctid` and content; the links load with exactly unique (source, target, link_type), and with a stricter rule each file stops and nothing is written |
| `r9a`–`r9c` | PGP attachments as in SQLite and `data/enrichment/pgp.json`, fingerprint recomputed from the stored key, key bytes equal the saved file, the saved proof page holds the snippet and shows the key, a proof page on another host is linked from the profile's own saved page, the key's creation and expiry (own parser, and `gpg --show-keys` when installed) are in the manifest, the notes and the README; `rss_published` dates equal SQLite, `youtube_dates.json` and the saved feeds; every unexported post is in the manifest |
| `r10` | README: every number equals the validator's own count, and there is no other number in its prose; the short version carries the public-figure warning, the catalog queries and the newer-export step |
| `r11` | an older export (one account and one subject under another key) is loaded first: this export on top stops on our own older row or leaves a stale one; with the older teardown first, all tables equal a fresh load |

### 9.7 Things to know

- `python -m collector export` recomputes the heuristic links and stamps them with the current time, so after it the
  `created_at` of `other` links in this export changes too.
- The heuristic snippets themselves contain ` | ` (the two compared values), the same separator the rationale uses.
- A link whose target has no profile row would be skipped and listed in the manifest (none exist today).
- `db/intelosint/deployed_schema.sql` is written from a dump of the deployed tables, not from the project itself. Where
  the dump and his documentation disagree (handle uniqueness, defaults, the excerpt check, the watchlist key) the dump
  was followed. Nothing here was run against the live Supabase project.
- The contact-detail rule covers the four lines the subject wrote. Evidence snippets (alias notes, link rationales)
  and message excerpts are verbatim; the validator fails when an e-mail address appears in a notes line, rationale
  or summary outside those four lines, so that it is decided and not shipped by accident.
- A teardown file matches the load file of the same export. After a newer export dropped a row, the old row is no
  longer in the new teardown list; tear down with the files of the export that was loaded (9.5).
- The alias evidence is the stored `evidence_snippet`, verbatim: usually the sentence, sometimes a headline, a list or
  a fixed-length cut, and it can contain the age or place of residence that the page prints. Whether to trim it is an
  open owner decision; the README states it as it is.
- Open questions that only the teammate's catalog output can settle: a uniqueness rule on `persona_links`, the ON
  DELETE actions, triggers. The load, the teardown and a second load are written to behave the same either way,
  except for a stricter link rule (9.5).
