-- Migration 004: where the evidence for the fields of migration 003 is saved. See docs/DATA-STANDARD.md section 9.1.
-- Apply with:  .venv/bin/python loop/apply_enrichment.py     (idempotent: runs this file only when
-- person.motivation_raw_path is missing). collector/db.py::connect() applies it the same way.
-- Adds person.motivation_raw_path, three columns on profile_pgp_key and the table profile_note.
-- Existing rows are not changed.
BEGIN;
ALTER TABLE person ADD COLUMN motivation_raw_path TEXT;

ALTER TABLE profile_pgp_key ADD COLUMN evidence_raw_path TEXT;
ALTER TABLE profile_pgp_key ADD COLUMN profile_link_raw_path TEXT;
ALTER TABLE profile_pgp_key ADD COLUMN profile_link_snippet TEXT;

CREATE TABLE IF NOT EXISTS profile_note (
  profile_id INTEGER PRIMARY KEY REFERENCES profile(profile_id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('attribution','caveat')),
  note       TEXT NOT NULL CHECK (trim(note) <> '')
);
COMMIT;
