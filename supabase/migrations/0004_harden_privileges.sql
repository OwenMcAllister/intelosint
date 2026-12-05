begin;
set local lock_timeout = '5s';
revoke all privileges on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
do $$
declare owner_name name;
begin
  if current_setting('server_version_num')::integer >= 170000 then
    execute 'revoke maintain on all tables in schema public from authenticated';
  end if;
  for owner_name in
    select current_user union
    select distinct pg_get_userbyid(defaclrole) from pg_default_acl
    where defaclnamespace='public'::regnamespace and pg_has_role(current_user,defaclrole,'MEMBER')
  loop
    execute format('alter default privileges for role %I in schema public revoke all on tables from anon, authenticated',owner_name);
  end loop;
end $$;
revoke insert, update, delete on public.platform_counts, public.motivation_counts from authenticated;
revoke update on public.pgp_keys, public.messages, public.persona_pgp_keys from authenticated;
create or replace function public.is_admin() returns boolean language sql stable security definer
set search_path='' as $$
  select coalesce((select p.is_admin from public.profiles p where p.id=auth.uid()),false);
$$;
-- rls_auto_enable uses only catalog objects and schema-qualified dynamic DDL.
alter function public.rls_auto_enable() set search_path = pg_catalog, pg_temp;

create or replace function public.ensure_profile(uid uuid, preferred text)
returns void language plpgsql set search_path='' as $$
declare
  base text := coalesce(nullif(btrim(left(regexp_replace(preferred,'[[:cntrl:]]','','g'),80)),''),'user');
  suffix text := '';
  attempt integer := 0;
begin
  loop
    if exists(select from public.profiles where id=uid) then return; end if;
    insert into public.profiles(id,username) values(uid,left(base,80-length(suffix)) || suffix)
      on conflict do nothing;
    if found then return; end if;
    attempt := attempt+1;
    suffix := attempt::text;
  end loop;
end $$;
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path='' as $$
declare wanted text := btrim(new.raw_user_meta_data->>'username');
begin
  if new.raw_user_meta_data->>'require_exact_username'='true'
     and length(wanted) between 1 and 80 and wanted !~ '[[:cntrl:]]' then
    insert into public.profiles(id,username) values(new.id,wanted);
  else
    perform public.ensure_profile(new.id,coalesce(nullif(wanted,''),split_part(new.email,'@',1)));
  end if;
  return new;
end $$;
do $$ begin
  if not exists(select from pg_constraint where conrelid='public.profiles'::regclass and conname='profiles_username_format') then
    alter table public.profiles add constraint profiles_username_format check
      (length(username) between 1 and 80 and username=btrim(username) and username !~ '[[:cntrl:]]') not valid;
  end if;
  if not exists(select from public.profiles where length(username) not between 1 and 80 or username<>btrim(username) or username ~ '[[:cntrl:]]') then
    alter table public.profiles validate constraint profiles_username_format;
  end if;
  if not exists(select from pg_constraint where conrelid='public.personas'::regclass and conname='personas_seen_order') then
    alter table public.personas add constraint personas_seen_order check (first_seen<=last_seen) not valid;
  end if;
  if not exists(select from public.personas where first_seen>last_seen) then
    alter table public.personas validate constraint personas_seen_order;
  end if;
end $$;
commit;
