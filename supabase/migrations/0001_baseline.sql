SET check_function_bodies = false;

CREATE SCHEMA IF NOT EXISTS public;

COMMENT ON SCHEMA public IS 'standard public schema';

CREATE TYPE public.actor_motivation AS ENUM (
    'financial',
    'espionage',
    'hacktivism',
    'other',
    'unknown'
);

CREATE TYPE public.key_proof AS ENUM (
    'posted_on_profile',
    'signed_message',
    'keyserver_only'
);

CREATE TYPE public.link_type AS ENUM (
    'shared_pgp_key',
    'signed_message',
    'profile_cross_link',
    'shared_onion_service',
    'other'
);

CREATE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(
    (select is_admin from profiles where id = auth.uid()),
    false
  )
$$;

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;

CREATE TABLE public.messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    persona_id uuid DEFAULT gen_random_uuid() NOT NULL,
    posted_at timestamp with time zone NOT NULL,
    url text,
    excerpt text,
    is_pgp_signed boolean DEFAULT false NOT NULL,
    signing_key_id uuid DEFAULT gen_random_uuid(),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.persona_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_persona_id uuid DEFAULT gen_random_uuid(),
    target_persona_id uuid DEFAULT gen_random_uuid(),
    link_type public.link_type NOT NULL,
    rationale text NOT NULL,
    evidence_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.persona_pgp_keys (
    pgp_key_id uuid DEFAULT gen_random_uuid() NOT NULL,
    proof public.key_proof NOT NULL,
    proof_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    persona_id uuid NOT NULL
);

CREATE TABLE public.personas (
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    actor_id uuid,
    platform text NOT NULL,
    handle text NOT NULL,
    profile_url text,
    avatar_source_url text,
    first_seen date,
    last_seen date,
    notes text,
    updated_at timestamp with time zone,
    id uuid NOT NULL,
    avatar_path text,
    avatar_sha256 text
);

COMMENT ON TABLE public.personas IS 'one account on one platform';

COMMENT ON COLUMN public.personas.avatar_source_url IS 'link to profile image';

CREATE TABLE public.pgp_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    fingerprint text NOT NULL,
    armored_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    username text NOT NULL,
    is_admin boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.threat_actors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    summary text,
    motivation public.actor_motivation DEFAULT 'unknown'::public.actor_motivation NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone,
    aliases text[] NOT NULL
);

CREATE TABLE public.watchlist (
    user_id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid DEFAULT gen_random_uuid(),
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.persona_links
    ADD CONSTRAINT persona_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.persona_pgp_keys
    ADD CONSTRAINT persona_pgp_keys_pkey PRIMARY KEY (persona_id, pgp_key_id);

ALTER TABLE ONLY public.personas
    ADD CONSTRAINT personas_handle_key UNIQUE (handle);

ALTER TABLE ONLY public.personas
    ADD CONSTRAINT personas_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pgp_keys
    ADD CONSTRAINT pgp_keys_fingerprint_key UNIQUE (fingerprint);

ALTER TABLE ONLY public.pgp_keys
    ADD CONSTRAINT pgp_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_username_key UNIQUE (username);

ALTER TABLE ONLY public.threat_actors
    ADD CONSTRAINT threat_actors_name_key UNIQUE (name);

ALTER TABLE ONLY public.threat_actors
    ADD CONSTRAINT threat_actors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.watchlist
    ADD CONSTRAINT watchlist_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_persona_id_fkey FOREIGN KEY (persona_id) REFERENCES public.personas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_signing_key_id_fkey FOREIGN KEY (signing_key_id) REFERENCES public.pgp_keys(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.persona_links
    ADD CONSTRAINT persona_links_source_persona_id_fkey FOREIGN KEY (source_persona_id) REFERENCES public.personas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.persona_links
    ADD CONSTRAINT persona_links_target_persona_id_fkey FOREIGN KEY (target_persona_id) REFERENCES public.personas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.persona_pgp_keys
    ADD CONSTRAINT persona_pgp_keys_persona_id_fkey FOREIGN KEY (persona_id) REFERENCES public.personas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.persona_pgp_keys
    ADD CONSTRAINT persona_pgp_keys_pgp_key_id_fkey FOREIGN KEY (pgp_key_id) REFERENCES public.pgp_keys(id);

ALTER TABLE ONLY public.personas
    ADD CONSTRAINT personas_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.threat_actors(id);

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id);

ALTER TABLE ONLY public.watchlist
    ADD CONSTRAINT watchlist_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.threat_actors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.watchlist
    ADD CONSTRAINT watchlist_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

CREATE POLICY "admins write" ON public.messages TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "admins write" ON public.persona_links TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "admins write" ON public.persona_pgp_keys TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "admins write" ON public.personas TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "admins write" ON public.pgp_keys TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "admins write" ON public.threat_actors TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own watchlist" ON public.watchlist TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

ALTER TABLE public.persona_links ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.persona_pgp_keys ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.personas ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.pgp_keys ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "read own profile" ON public.profiles FOR SELECT TO authenticated USING ((id = auth.uid()));

CREATE POLICY "signed-in users read" ON public.messages FOR SELECT TO authenticated USING (true);

CREATE POLICY "signed-in users read" ON public.persona_links FOR SELECT TO authenticated USING (true);

CREATE POLICY "signed-in users read" ON public.persona_pgp_keys FOR SELECT TO authenticated USING (true);

CREATE POLICY "signed-in users read" ON public.personas FOR SELECT TO authenticated USING (true);

CREATE POLICY "signed-in users read" ON public.pgp_keys FOR SELECT TO authenticated USING (true);

CREATE POLICY "signed-in users read" ON public.threat_actors FOR SELECT TO authenticated USING (true);

ALTER TABLE public.threat_actors ENABLE ROW LEVEL SECURITY;

CREATE POLICY "update own profile" ON public.profiles FOR UPDATE TO authenticated USING ((id = auth.uid())) WITH CHECK ((id = auth.uid()));

ALTER TABLE public.watchlist ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;

GRANT ALL ON FUNCTION public.is_admin() TO anon;
GRANT ALL ON FUNCTION public.is_admin() TO authenticated;
GRANT ALL ON FUNCTION public.is_admin() TO service_role;

GRANT ALL ON FUNCTION public.rls_auto_enable() TO anon;
GRANT ALL ON FUNCTION public.rls_auto_enable() TO authenticated;
GRANT ALL ON FUNCTION public.rls_auto_enable() TO service_role;

-- Local Supabase pre-grants privileges to anon on new tables.
REVOKE ALL ON public.messages, public.persona_links, public.persona_pgp_keys,
  public.personas, public.pgp_keys, public.profiles, public.threat_actors, public.watchlist FROM anon;
GRANT ALL ON TABLE public.messages TO authenticated;
GRANT ALL ON TABLE public.messages TO service_role;

GRANT ALL ON TABLE public.persona_links TO authenticated;
GRANT ALL ON TABLE public.persona_links TO service_role;

GRANT ALL ON TABLE public.persona_pgp_keys TO authenticated;
GRANT ALL ON TABLE public.persona_pgp_keys TO service_role;

GRANT ALL ON TABLE public.personas TO authenticated;
GRANT ALL ON TABLE public.personas TO service_role;

GRANT ALL ON TABLE public.pgp_keys TO authenticated;
GRANT ALL ON TABLE public.pgp_keys TO service_role;

GRANT ALL ON TABLE public.profiles TO service_role;
REVOKE ALL ON TABLE public.profiles FROM authenticated, anon;
GRANT SELECT ON TABLE public.profiles TO authenticated;

GRANT UPDATE(username) ON TABLE public.profiles TO authenticated;

GRANT ALL ON TABLE public.threat_actors TO authenticated;
GRANT ALL ON TABLE public.threat_actors TO service_role;

GRANT ALL ON TABLE public.watchlist TO authenticated;
GRANT ALL ON TABLE public.watchlist TO service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;

INSERT INTO storage.buckets (id,name,public) VALUES ('persona-avatars','persona-avatars',false);
CREATE POLICY "persona avatars read" ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id = 'persona-avatars');
CREATE POLICY "persona avatars admin" ON storage.objects TO authenticated
 USING (bucket_id = 'persona-avatars' AND public.is_admin())
 WITH CHECK (bucket_id = 'persona-avatars' AND public.is_admin());
