-- The ON DELETE actions that the intelosint documentation (documentation/db_schema.md) gives for its foreign keys.
-- The Supabase dump we reconstructed deployed_schema.sql from does not show ON DELETE actions, so we do not know
-- which ones the deployed tables have. loop/validate_intelosint.py applies this file on top of deployed_schema.sql
-- to test the teardown files a second time: they must behave the same with plain foreign keys (no action) and with
-- these, and must never delete, or cascade to, a row that our files did not insert.
-- Like deployed_schema.sql this is test scaffolding. It is not a migration for his project and was never run there.
ALTER TABLE public.profiles
  DROP CONSTRAINT profiles_id_fkey,
  ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users (id) ON DELETE CASCADE;
ALTER TABLE public.personas
  DROP CONSTRAINT personas_actor_id_fkey,
  ADD CONSTRAINT personas_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.threat_actors (id) ON DELETE SET NULL;
ALTER TABLE public.persona_pgp_keys
  DROP CONSTRAINT persona_pgp_keys_pgp_key_id_fkey,
  DROP CONSTRAINT persona_pgp_keys_persona_id_fkey,
  ADD CONSTRAINT persona_pgp_keys_pgp_key_id_fkey FOREIGN KEY (pgp_key_id) REFERENCES public.pgp_keys (id) ON DELETE CASCADE,
  ADD CONSTRAINT persona_pgp_keys_persona_id_fkey FOREIGN KEY (persona_id) REFERENCES public.personas (id) ON DELETE CASCADE;
ALTER TABLE public.persona_links
  DROP CONSTRAINT persona_links_source_persona_id_fkey,
  DROP CONSTRAINT persona_links_target_persona_id_fkey,
  ADD CONSTRAINT persona_links_source_persona_id_fkey FOREIGN KEY (source_persona_id) REFERENCES public.personas (id) ON DELETE CASCADE,
  ADD CONSTRAINT persona_links_target_persona_id_fkey FOREIGN KEY (target_persona_id) REFERENCES public.personas (id) ON DELETE CASCADE;
ALTER TABLE public.messages
  DROP CONSTRAINT messages_persona_id_fkey,
  DROP CONSTRAINT messages_signing_key_id_fkey,
  ADD CONSTRAINT messages_persona_id_fkey FOREIGN KEY (persona_id) REFERENCES public.personas (id) ON DELETE CASCADE,
  ADD CONSTRAINT messages_signing_key_id_fkey FOREIGN KEY (signing_key_id) REFERENCES public.pgp_keys (id) ON DELETE SET NULL;
ALTER TABLE public.watchlist
  DROP CONSTRAINT watchlist_user_id_fkey,
  DROP CONSTRAINT watchlist_actor_id_fkey,
  ADD CONSTRAINT watchlist_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles (id) ON DELETE CASCADE,
  ADD CONSTRAINT watchlist_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.threat_actors (id) ON DELETE CASCADE;
