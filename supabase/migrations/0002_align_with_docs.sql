begin;
set local search_path = public, pg_catalog;

-- Only replace known legacy definitions. Unexpected constraints abort the
-- transaction for operator review instead of silently removing custom rules.
do $$
declare
  item record;
  existing text;
begin
  for item in select * from (values
    ('watchlist','watchlist_pkey','PRIMARY KEY (user_id)','watchlist_pkey','PRIMARY KEY (user_id, actor_id)'),
    ('personas','personas_handle_key','UNIQUE (handle)','personas_platform_handle_key','UNIQUE (platform, handle)'),
    ('personas','personas_actor_id_fkey','FOREIGN KEY (actor_id) REFERENCES threat_actors(id)','personas_actor_id_fkey','FOREIGN KEY (actor_id) REFERENCES threat_actors(id) ON DELETE SET NULL'),
    ('profiles','profiles_id_fkey','FOREIGN KEY (id) REFERENCES auth.users(id)','profiles_id_fkey','FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE'),
    ('persona_pgp_keys','persona_pgp_keys_pgp_key_id_fkey','FOREIGN KEY (pgp_key_id) REFERENCES pgp_keys(id)','persona_pgp_keys_pgp_key_id_fkey','FOREIGN KEY (pgp_key_id) REFERENCES pgp_keys(id) ON DELETE CASCADE')
  ) as rules(tbl, old_name, old_def, new_name, new_def)
  loop
    select pg_get_constraintdef(oid) into existing from pg_constraint
      where conrelid=item.tbl::regclass and conname=item.old_name;
    if existing=item.old_def then
      execute format('alter table %I drop constraint %I',item.tbl,item.old_name);
    elsif existing is not null and existing<>item.new_def then
      raise exception 'Unexpected definition for %', item.old_name;
    end if;
    if not exists(select from pg_constraint where conrelid=item.tbl::regclass and pg_get_constraintdef(oid)=item.new_def) then
      execute format('alter table %I add constraint %I %s', item.tbl,item.new_name,item.new_def);
    end if;
  end loop;
  if not exists(select from pg_constraint where conrelid='messages'::regclass and conname='messages_excerpt_length') then
    alter table messages add constraint messages_excerpt_length check (char_length(excerpt)<=500) not valid;
  end if;
  if not exists(select from messages where char_length(excerpt)>500) then
    alter table messages validate constraint messages_excerpt_length;
  end if;
end $$;

alter table profiles add column if not exists avatar_path text;
grant update(avatar_path) on profiles to authenticated;

create or replace function public.ensure_profile(uid uuid, preferred text)
returns void language plpgsql set search_path='' as $$
declare
  base text := coalesce(nullif(trim(preferred),''),'user');
  suffix integer := 0;
begin
  loop
    if exists(select from public.profiles where id=uid) then return; end if;
    insert into public.profiles(id,username) values(uid, base || case when suffix=0 then '' else suffix::text end)
      on conflict do nothing;
    if found then return; end if;
    suffix := suffix+1;
  end loop;
end $$;
revoke all on function public.ensure_profile(uuid,text) from public,anon,authenticated;
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- An app signup reserves its exact username atomically. Imported users and
  -- other Auth clients still receive the documented numeric fallback.
  if new.raw_user_meta_data->>'require_exact_username' = 'true'
     and nullif(trim(new.raw_user_meta_data->>'username'),'') is not null then
    insert into public.profiles(id,username) values(new.id,trim(new.raw_user_meta_data->>'username'));
    return new;
  end if;
  perform public.ensure_profile(new.id,coalesce(nullif(trim(new.raw_user_meta_data->>'username'),''),split_part(new.email,'@',1)));
  return new;
end $$;
revoke all on function public.handle_new_user() from public,anon,authenticated;
create or replace trigger create_user_profile after insert on auth.users
 for each row execute function public.handle_new_user();
select public.ensure_profile(id,coalesce(nullif(trim(raw_user_meta_data->>'username'),''),split_part(email,'@',1)))
 from auth.users u where not exists(select from profiles p where p.id=u.id);

-- The signup form may check a single proposed username without exposing profile rows.
create or replace function public.username_taken(candidate text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.profiles where username=candidate)
$$;
grant execute on function public.username_taken(text) to anon,authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('profile-avatars','profile-avatars',false,4194304,array['image/png','image/jpeg','image/webp','image/gif'])
on conflict(id) do nothing;
drop policy if exists "own profile avatar folder" on storage.objects;
create policy "own profile avatar folder" on storage.objects to authenticated
 using (bucket_id='profile-avatars' and (storage.foldername(name))[1]=auth.uid()::text)
 with check (bucket_id='profile-avatars' and (storage.foldername(name))[1]=auth.uid()::text);
commit;
