-- Migration 002: cyber cohort. Apply once to an existing data/personas.sqlite:
--   sqlite3 data/personas.sqlite < db/migrations/002_cyber_cohort.sql
-- Adds person.cohort / legal_status* / aliases_json and allows link.edge_type = 'official_attribution'.
PRAGMA foreign_keys = OFF;
BEGIN;
ALTER TABLE person ADD COLUMN cohort TEXT NOT NULL DEFAULT 'public_figure';
ALTER TABLE person ADD COLUMN legal_status TEXT;
ALTER TABLE person ADD COLUMN legal_status_summary TEXT;
ALTER TABLE person ADD COLUMN legal_status_as_of TEXT;
ALTER TABLE person ADD COLUMN legal_status_source_url TEXT;
ALTER TABLE person ADD COLUMN aliases_json TEXT;

DROP VIEW IF EXISTS link_bidirectional;
CREATE TABLE link_new (
  link_id              INTEGER PRIMARY KEY,
  from_profile_id      INTEGER NOT NULL REFERENCES profile(profile_id) ON DELETE CASCADE,
  to_profile_id        INTEGER REFERENCES profile(profile_id) ON DELETE SET NULL,
  to_url               TEXT NOT NULL,
  to_platform          TEXT,
  to_handle_normalized TEXT,
  edge_type            TEXT NOT NULL CHECK (edge_type IN (
                         'platform_verified_link','self_declared_website_field','self_declared_bio_url',
                         'about_panel','linktree','hub_website','post_link','official_attribution',
                         'same_external_url','same_avatar_phash','same_handle','same_display_name')),
  confidence           REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  platform_verified    INTEGER NOT NULL DEFAULT 0,
  evidence_url         TEXT NOT NULL,
  evidence_snippet     TEXT NOT NULL,
  evidence_field       TEXT,
  evidence_raw_path    TEXT,
  evidence_fetched_at  TEXT NOT NULL,
  redirect_chain_json  TEXT,
  run_id               INTEGER REFERENCES run(run_id),
  created_at           TEXT NOT NULL,
  UNIQUE (from_profile_id, to_url, edge_type)
);
INSERT INTO link_new SELECT link_id, from_profile_id, to_profile_id, to_url, to_platform, to_handle_normalized, edge_type, confidence,
       platform_verified, evidence_url, evidence_snippet, evidence_field, evidence_raw_path, evidence_fetched_at, redirect_chain_json, run_id, created_at FROM link;
DROP TABLE link;
ALTER TABLE link_new RENAME TO link;
CREATE INDEX IF NOT EXISTS link_to_idx   ON link(to_profile_id);
CREATE INDEX IF NOT EXISTS link_type_idx ON link(edge_type);
CREATE VIEW link_bidirectional AS
SELECT a.link_id AS ab_link_id, b.link_id AS ba_link_id,
       a.from_profile_id, a.to_profile_id, MIN(a.confidence, b.confidence) AS min_confidence
FROM link a JOIN link b
  ON a.from_profile_id = b.to_profile_id AND a.to_profile_id = b.from_profile_id
WHERE a.to_profile_id IS NOT NULL AND a.from_profile_id < b.from_profile_id;
COMMIT;
PRAGMA foreign_keys = ON;
