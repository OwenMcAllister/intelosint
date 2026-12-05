-- Migration 003: fields needed to export into the intelosint (Supabase) schema. See docs/DATA-STANDARD.md section 9.
-- Apply with:  .venv/bin/python loop/apply_enrichment.py     (idempotent: runs this file only when person.motivation is missing)
-- collector/db.py::connect() applies it the same way. Running this file by hand a second time fails on the first
-- ALTER TABLE ("duplicate column name") and changes nothing.
-- Adds person.motivation*, post.posted_at_src and the tables pgp_key / profile_pgp_key. Existing rows are not changed.
BEGIN;
ALTER TABLE person ADD COLUMN motivation TEXT NOT NULL DEFAULT 'unknown'
  CHECK (motivation IN ('financial','espionage','hacktivism','unknown'));
ALTER TABLE person ADD COLUMN motivation_basis TEXT
  CHECK (motivation_basis IS NULL OR motivation_basis IN ('official_adjudicated','official_statement','self_described'));
ALTER TABLE person ADD COLUMN motivation_quote TEXT;
ALTER TABLE person ADD COLUMN motivation_source_url TEXT;

ALTER TABLE post ADD COLUMN posted_at_src TEXT;

CREATE TABLE IF NOT EXISTS pgp_key (
  pgp_key_id   INTEGER PRIMARY KEY,
  fingerprint  TEXT NOT NULL UNIQUE CHECK (fingerprint <> '' AND fingerprint NOT GLOB '*[^0-9A-F]*'),
  armored_key  TEXT,
  source_url   TEXT NOT NULL,
  raw_path     TEXT,
  fetched_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profile_pgp_key (
  profile_id       INTEGER NOT NULL REFERENCES profile(profile_id) ON DELETE CASCADE,
  pgp_key_id       INTEGER NOT NULL REFERENCES pgp_key(pgp_key_id) ON DELETE CASCADE,
  proof            TEXT NOT NULL CHECK (proof IN ('posted_on_profile','signed_message','keyserver_only')),
  proof_url        TEXT NOT NULL,
  evidence_snippet TEXT,
  PRIMARY KEY (profile_id, pgp_key_id)
);
COMMIT;
