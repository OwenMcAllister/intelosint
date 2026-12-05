-- Reconstruction of the intelosint app's DEPLOYED Supabase schema, written from the Supabase dump of our teammate's
-- tables. Used only by loop/validate_intelosint.py to prove that dist/intelosint/*.sql loads. It is not a migration
-- for his project and was never run against it.
--
-- Where the deployed tables differ from his documentation (documentation/db_schema.md), the dump wins:
--   personas.handle is UNIQUE on its own (the docs say unique (platform, handle))
--   personas.id has no default
--   threat_actors.aliases is NOT NULL without a default
--   messages.excerpt has no length check in the dump (the docs say char_length(excerpt) <= 500)
--   watchlist's primary key is user_id only (the docs say (user_id, actor_id))
--   eight foreign-key columns default to gen_random_uuid() (profiles.id, persona_pgp_keys.pgp_key_id,
--     persona_links.source_persona_id and target_persona_id, messages.persona_id and signing_key_id, watchlist.user_id
--     and actor_id): an INSERT that leaves one of them out gets a random id and fails the foreign key, so every
--     statement of ours names every column
-- loop/validate_intelosint.py (check s1) compares every column of this file with its own copy of the dump.
-- Not reconstructed, because the dump does not show them and they do not affect loading: ON DELETE actions,
-- row-level-security policies, triggers, indexes other than the constraint indexes, the storage bucket.
-- ON DELETE actions do matter for the teardown files; documented_on_delete.sql adds the ones his documentation
-- lists, and the validator tests the teardown with and without them.
-- Enum values come from his documentation.
-- "auth" is a stub for Supabase Auth: only auth.users(id), which profiles.id points at.

CREATE SCHEMA auth;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY
);

CREATE TYPE public.actor_motivation AS ENUM ('financial', 'espionage', 'hacktivism', 'unknown');
CREATE TYPE public.link_type AS ENUM ('shared_pgp_key', 'signed_message', 'profile_cross_link', 'shared_onion_service', 'other');
CREATE TYPE public.key_proof AS ENUM ('posted_on_profile', 'signed_message', 'keyserver_only');

CREATE TABLE public.threat_actors (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  summary text,
  motivation public.actor_motivation NOT NULL DEFAULT 'unknown',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  aliases text[] NOT NULL,
  CONSTRAINT threat_actors_pkey PRIMARY KEY (id),
  CONSTRAINT threat_actors_name_key UNIQUE (name)
);

CREATE TABLE public.profiles (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  username text NOT NULL,
  is_admin boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_pkey PRIMARY KEY (id),
  CONSTRAINT profiles_username_key UNIQUE (username),
  CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users (id)
);

CREATE TABLE public.personas (
  created_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  platform text NOT NULL,
  handle text NOT NULL,
  profile_url text,
  avatar_source_url text,
  first_seen date,
  last_seen date,
  notes text,
  updated_at timestamptz,
  id uuid NOT NULL,
  avatar_path text,
  avatar_sha256 text,
  CONSTRAINT personas_pkey PRIMARY KEY (id),
  CONSTRAINT personas_handle_key UNIQUE (handle),
  CONSTRAINT personas_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.threat_actors (id)
);

CREATE TABLE public.pgp_keys (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  fingerprint text NOT NULL,
  armored_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pgp_keys_pkey PRIMARY KEY (id),
  CONSTRAINT pgp_keys_fingerprint_key UNIQUE (fingerprint)
);

CREATE TABLE public.persona_pgp_keys (
  pgp_key_id uuid NOT NULL DEFAULT gen_random_uuid(),
  proof public.key_proof NOT NULL,
  proof_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  persona_id uuid NOT NULL,
  CONSTRAINT persona_pgp_keys_pkey PRIMARY KEY (persona_id, pgp_key_id),
  CONSTRAINT persona_pgp_keys_pgp_key_id_fkey FOREIGN KEY (pgp_key_id) REFERENCES public.pgp_keys (id),
  CONSTRAINT persona_pgp_keys_persona_id_fkey FOREIGN KEY (persona_id) REFERENCES public.personas (id)
);

CREATE TABLE public.persona_links (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  source_persona_id uuid DEFAULT gen_random_uuid(),
  target_persona_id uuid DEFAULT gen_random_uuid(),
  link_type public.link_type NOT NULL,
  rationale text NOT NULL,
  evidence_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT persona_links_pkey PRIMARY KEY (id),
  CONSTRAINT persona_links_source_persona_id_fkey FOREIGN KEY (source_persona_id) REFERENCES public.personas (id),
  CONSTRAINT persona_links_target_persona_id_fkey FOREIGN KEY (target_persona_id) REFERENCES public.personas (id)
);

CREATE TABLE public.messages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  persona_id uuid NOT NULL DEFAULT gen_random_uuid(),
  posted_at timestamptz NOT NULL,
  url text,
  excerpt text,
  is_pgp_signed boolean NOT NULL DEFAULT false,
  signing_key_id uuid DEFAULT gen_random_uuid(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messages_pkey PRIMARY KEY (id),
  CONSTRAINT messages_persona_id_fkey FOREIGN KEY (persona_id) REFERENCES public.personas (id),
  CONSTRAINT messages_signing_key_id_fkey FOREIGN KEY (signing_key_id) REFERENCES public.pgp_keys (id)
);

CREATE TABLE public.watchlist (
  user_id uuid NOT NULL DEFAULT gen_random_uuid(),
  actor_id uuid DEFAULT gen_random_uuid(),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT watchlist_pkey PRIMARY KEY (user_id),
  CONSTRAINT watchlist_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles (id),
  CONSTRAINT watchlist_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.threat_actors (id)
);
