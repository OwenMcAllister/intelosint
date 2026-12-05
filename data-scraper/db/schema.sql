-- COMP 426 OSINT persona graph. SQLite 3.38+. Timestamps ISO-8601 UTC text; booleans 0/1; JSON as TEXT.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS person (
  person_id        INTEGER PRIMARY KEY,
  slug             TEXT NOT NULL UNIQUE,                -- 's1mple' (from targets.yaml)
  display_name     TEXT NOT NULL,
  category         TEXT NOT NULL,                       -- esports | streamer | creator | politics | journalist | tech | brand | athlete
  difficulty       TEXT,                                -- trivial_same_handle | medium_handles_differ | hard_indirect
  is_public_figure INTEGER NOT NULL DEFAULT 1,
  is_adult         INTEGER NOT NULL DEFAULT 1,
  inclusion_note   TEXT,
  cohort           TEXT NOT NULL DEFAULT 'public_figure',  -- public_figure | cyber_attributed | cyber_reformed | cyber_group
  legal_status     TEXT,                                -- cyber cohorts only, exactly as the source states: convicted | pleaded_guilty | indicted | sanctioned | wanted | pardoned | none
  legal_status_summary    TEXT,                         -- one sentence mirroring the source wording
  legal_status_as_of      TEXT,
  legal_status_source_url TEXT,                         -- primary source (government page / court record / subject's own account)
  aliases_json     TEXT,                                -- JSON array of aliases exactly as the official record prints them
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT,
  motivation       TEXT NOT NULL DEFAULT 'unknown'      -- intelosint actor_motivation; only loop/apply_enrichment.py sets it, with a quoted source
                   CHECK (motivation IN ('financial','espionage','hacktivism','unknown')),
  motivation_basis TEXT                                 -- who states the motivation: a court finding, an official statement, or the subject
                   CHECK (motivation_basis IS NULL OR motivation_basis IN ('official_adjudicated','official_statement','self_described')),
  motivation_quote TEXT,                                -- the sentence that states it, verbatim from motivation_source_url
  motivation_source_url TEXT,
  motivation_raw_path TEXT                              -- saved copy of that page; the quote must be in its text (tags stripped, entities decoded)
);

CREATE TABLE IF NOT EXISTS run (
  run_id             INTEGER PRIMARY KEY,
  started_at         TEXT NOT NULL,
  finished_at        TEXT,
  collector_version  TEXT NOT NULL,                     -- git sha of the collector code
  operator           TEXT,                              -- 'collector' | 'validator' | initials
  egress_class       TEXT,                              -- datacenter | residential | campus
  methods_enabled    TEXT,                              -- JSON array of source_method values used
  rate_limit_rps     REAL,
  profiles_requested INTEGER,
  profiles_ok        INTEGER,
  profiles_failed    INTEGER,
  requests_made      INTEGER,
  requests_log_path  TEXT,                              -- data/requests/<run_id>.jsonl
  status             TEXT NOT NULL DEFAULT 'running',   -- running | ok | partial | failed
  notes              TEXT,
  config_json        TEXT
);

CREATE TABLE IF NOT EXISTS profile (
  profile_id           INTEGER PRIMARY KEY,
  person_id            INTEGER NOT NULL REFERENCES person(person_id) ON DELETE CASCADE,
  platform             TEXT NOT NULL,     -- x | instagram | twitch | telegram | youtube | tiktok | kick | github | bluesky | mastodon | website | linktree | taplink | facebook | vk | snapchat | kwai | truth_social | gettr | linkedin | bip | nsosyal | discord | patreon | official_record (government/court page, fetched once) | alias (leaf: a published alias, never fetched)
  handle               TEXT NOT NULL,     -- as shown on the platform, case preserved
  handle_normalized    TEXT NOT NULL,     -- see docs/DATA-STANDARD.md "Normalization"
  platform_user_id     TEXT,              -- X rest_id, Twitch id, YouTube UC..., TikTok id, Telegram -100..., Bluesky DID, Kick id
  canonical_url        TEXT NOT NULL,
  account_kind         TEXT,              -- personal | brand | official_office | fan | team | group | bot | server | hub_site
  display_name         TEXT,
  bio                  TEXT,
  website_url          TEXT,              -- the single structured website field, redirectors expanded
  location             TEXT,              -- exactly as declared; never inferred
  avatar_url           TEXT,
  avatar_path          TEXT,              -- data/avatars/<platform>-<handle_normalized>.<ext>
  avatar_sha256        TEXT,
  avatar_phash         TEXT,              -- 64-bit perceptual hash, hex
  banner_url           TEXT,
  follower_count       INTEGER,
  follower_count_exact INTEGER,           -- 0 when the source was abbreviated ('21.5M')
  following_count      INTEGER,
  post_count           INTEGER,
  verified             INTEGER,           -- badge present (0/1)
  verified_type        TEXT,              -- blue | government | business | partner | affiliate | telegram | tiktok | youtube | kick | none
  account_created_at   TEXT,
  account_created_src  TEXT,              -- api | ssr_meta | joined_text | first_post_proxy | snowflake | rss_published
  latest_post_id       TEXT,
  latest_post_url      TEXT,
  latest_post_at       TEXT,
  pinned_post_id       TEXT,
  pinned_post_url      TEXT,
  declared_links_json  TEXT,              -- JSON array of {label, url, expanded_url, source_field}
  visibility           TEXT NOT NULL DEFAULT 'public',  -- public | private | login_walled | not_found | suspended | not_collected
  raw_json             TEXT NOT NULL,     -- untouched source payload (parsed JSON / JSON-LD / extracted fields); '{}' for leaf nodes
  raw_blob_path        TEXT,              -- data/raw/<platform>/<handle_normalized>/<fetched_at>.<html|json>.gz
  source_method        TEXT NOT NULL,     -- enum in docs/DATA-STANDARD.md; 'declared_only' for leaf nodes
  source_url           TEXT NOT NULL,     -- the URL actually fetched (or the declaring page for leaf nodes)
  http_status          INTEGER,
  fetched_at           TEXT NOT NULL,
  run_id               INTEGER REFERENCES run(run_id),
  UNIQUE (platform, handle_normalized)
);
CREATE INDEX IF NOT EXISTS profile_person_idx ON profile(person_id);

CREATE TABLE IF NOT EXISTS link (
  link_id              INTEGER PRIMARY KEY,
  from_profile_id      INTEGER NOT NULL REFERENCES profile(profile_id) ON DELETE CASCADE,
  to_profile_id        INTEGER REFERENCES profile(profile_id) ON DELETE SET NULL,
  to_url               TEXT NOT NULL,                   -- declared/derived target URL, redirectors expanded
  to_platform          TEXT,
  to_handle_normalized TEXT,
  edge_type            TEXT NOT NULL CHECK (edge_type IN (
                         'platform_verified_link','self_declared_website_field','self_declared_bio_url',
                         'about_panel','linktree','hub_website','post_link','official_attribution',
                         'same_external_url','same_avatar_phash','same_handle','same_display_name')),
  confidence           REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  platform_verified    INTEGER NOT NULL DEFAULT 0,
  evidence_url         TEXT NOT NULL,                   -- page where the declaration was observed
  evidence_snippet     TEXT NOT NULL,                   -- <= 500 chars of the exact text/markup, copied verbatim from the raw file
  evidence_field       TEXT,                            -- website | bio | description | panel | about_links | sameAs | linktree.links | footer | post | socials
  evidence_raw_path    TEXT,                            -- data/raw/... file that contains evidence_snippet (required for declared edges)
  evidence_fetched_at  TEXT NOT NULL,
  redirect_chain_json  TEXT,
  run_id               INTEGER REFERENCES run(run_id),
  created_at           TEXT NOT NULL,
  UNIQUE (from_profile_id, to_url, edge_type)
);
CREATE INDEX IF NOT EXISTS link_to_idx   ON link(to_profile_id);
CREATE INDEX IF NOT EXISTS link_type_idx ON link(edge_type);

CREATE TABLE IF NOT EXISTS post (
  post_id            INTEGER PRIMARY KEY,
  profile_id         INTEGER NOT NULL REFERENCES profile(profile_id) ON DELETE CASCADE,
  platform_post_id   TEXT NOT NULL,
  url                TEXT,
  posted_at          TEXT,
  text               TEXT,                              -- NULL when targets.yaml says store_post_text: false
  outbound_urls_json TEXT,                              -- JSON array of expanded URLs found in the post
  view_count         INTEGER,
  is_pinned          INTEGER NOT NULL DEFAULT 0,
  raw_json           TEXT,
  source_method      TEXT NOT NULL,
  fetched_at         TEXT NOT NULL,
  run_id             INTEGER REFERENCES run(run_id),
  posted_at_src      TEXT,                              -- NULL = posted_at came with the post itself; otherwise where a later-filled date came from (e.g. rss_published)
  UNIQUE (profile_id, platform_post_id)
);

-- PGP keys a profile publishes (docs/DATA-STANDARD.md section 9). Filled only by loop/apply_enrichment.py.
CREATE TABLE IF NOT EXISTS pgp_key (
  pgp_key_id   INTEGER PRIMARY KEY,
  fingerprint  TEXT NOT NULL UNIQUE CHECK (fingerprint <> '' AND fingerprint NOT GLOB '*[^0-9A-F]*'),  -- uppercase hex, no spaces
  armored_key  TEXT,                                    -- ASCII-armored public key when the page publishes it
  source_url   TEXT NOT NULL,                           -- the page the key or fingerprint was read from
  raw_path     TEXT,                                    -- saved copy of that page
  fetched_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profile_pgp_key (
  profile_id       INTEGER NOT NULL REFERENCES profile(profile_id) ON DELETE CASCADE,
  pgp_key_id       INTEGER NOT NULL REFERENCES pgp_key(pgp_key_id) ON DELETE CASCADE,
  proof            TEXT NOT NULL CHECK (proof IN ('posted_on_profile','signed_message','keyserver_only')),
  proof_url        TEXT NOT NULL,                       -- where the profile shows it controls the key
  evidence_snippet TEXT,
  evidence_raw_path TEXT,                               -- saved copy of proof_url; holds evidence_snippet and the key, its fingerprint or its 64-bit key id
  profile_link_raw_path TEXT,                           -- when proof_url is not on a host of the subject's own profiles: the saved page of this
  profile_link_snippet  TEXT,                           --   profile that links to proof_url, and the passage of it that does
  PRIMARY KEY (profile_id, pgp_key_id)
);

-- A sentence of targets.yaml about one profile that the intelosint export must carry (section 9.1). Filled only by
-- loop/apply_enrichment.py, which checks that the text is literally in a `note` of the same subject in targets.yaml.
CREATE TABLE IF NOT EXISTS profile_note (
  profile_id INTEGER PRIMARY KEY REFERENCES profile(profile_id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('attribution','caveat')),  -- attribution: why the account is listed for the subject; caveat: a warning about the row
  note       TEXT NOT NULL CHECK (trim(note) <> '')
);

CREATE VIEW IF NOT EXISTS link_bidirectional AS
SELECT a.link_id AS ab_link_id, b.link_id AS ba_link_id,
       a.from_profile_id, a.to_profile_id, MIN(a.confidence, b.confidence) AS min_confidence
FROM link a JOIN link b
  ON a.from_profile_id = b.to_profile_id AND a.to_profile_id = b.from_profile_id
WHERE a.to_profile_id IS NOT NULL AND a.from_profile_id < b.from_profile_id;
CREATE TABLE IF NOT EXISTS actor_relation (
  relation_id INTEGER PRIMARY KEY,
  from_person_id INTEGER NOT NULL REFERENCES person(person_id) ON DELETE CASCADE,
  to_person_id INTEGER NOT NULL REFERENCES person(person_id) ON DELETE CASCADE,
  matched_term TEXT NOT NULL CHECK(length(matched_term) >= 5),
  record_profile_id INTEGER NOT NULL REFERENCES profile(profile_id) ON DELETE CASCADE,
  evidence_url TEXT NOT NULL,
  evidence_snippet TEXT NOT NULL,
  evidence_raw_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK(from_person_id <> to_person_id),
  UNIQUE(from_person_id, to_person_id, record_profile_id)
);
