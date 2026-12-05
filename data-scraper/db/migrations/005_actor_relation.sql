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
