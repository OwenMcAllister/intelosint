-- Parse offsets explicitly so PostgreSQL rounding and session timezone cannot change an identity.
create or replace function public.dataset_posting_time(raw_time text) returns timestamptz
language plpgsql immutable strict set search_path = '' as $$
declare
  parts text[];
  posting timestamptz;
begin
  parts := regexp_match(raw_time,
    '^([0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9])(\.[0-9]+)?(Z|([+-])([01][0-9]|2[0-3]):([0-5][0-9]))$');
  if parts is null then
    raise invalid_datetime_format using message = 'Expected an ISO timestamp with an explicit timezone';
  end if;
  posting := (parts[1] || left(coalesce(parts[3],''),7) || 'Z')::timestamptz;
  if parts[4] <> 'Z' then
    posting := posting - (case parts[5] when '-' then -1 else 1 end) *
      make_interval(hours => parts[6]::integer, mins => parts[7]::integer);
  end if;
  return posting;
end
$$;
revoke all on function public.dataset_posting_time(text) from public, anon;
grant execute on function public.dataset_posting_time(text) to authenticated, service_role;

-- Serialize competing imports for one persona. Collector upserts remain ordinary writes.
create or replace function public.import_message(persona uuid, evidence jsonb)
returns setof public.messages language plpgsql volatile security invoker
set search_path = '' as $$
declare
  posting timestamptz := public.dataset_posting_time(evidence->>'posted_at');
begin
  perform pg_advisory_xact_lock(hashtextextended(persona::text, 0));
  if exists (select from public.messages m where m.persona_id = persona
    and m.posted_at = posting
    and coalesce(m.url,'') = coalesce(evidence->>'url','')
    and coalesce(m.excerpt,'') = coalesce(evidence->>'excerpt','')) then
    raise unique_violation using message = 'Matching message exists';
  end if;
  return query insert into public.messages
    (persona_id, posted_at, url, excerpt, metadata, is_pgp_signed, signing_key_id)
    values (persona, posting, evidence->>'url', evidence->>'excerpt',
      coalesce(evidence->'metadata','{}'::jsonb),
      coalesce((evidence->>'is_pgp_signed')::boolean,false),
      (evidence->>'signing_key_id')::uuid) returning *;
end
$$;
revoke all on function public.import_message(uuid,jsonb) from public, anon;
grant execute on function public.import_message(uuid,jsonb) to authenticated;

create or replace function public.edit_personas(record_id uuid, patch jsonb, prior jsonb)
returns setof public.personas language sql volatile security invoker
set search_path = '' as $$
  update public.personas as t
  set (handle, platform, actor_id, profile_url, avatar_source_url, first_seen, last_seen, notes, updated_at) =
    (select handle, platform, actor_id, profile_url, avatar_source_url, first_seen, last_seen, notes, updated_at from jsonb_populate_record(t, patch))
  where t.id = record_id and t is not distinct from jsonb_populate_record(t, prior)
  returning t.*
$$;
revoke all on function public.edit_personas(uuid,jsonb,jsonb) from public, anon;
grant execute on function public.edit_personas(uuid,jsonb,jsonb) to authenticated;

create or replace function public.edit_persona_links(record_id uuid, patch jsonb, prior jsonb)
returns setof public.persona_links language sql volatile security invoker
set search_path = '' as $$
  update public.persona_links as t
  set (link_type, rationale, evidence_url) =
    (select link_type, rationale, evidence_url from jsonb_populate_record(t, patch))
  where t.id = record_id and t is not distinct from jsonb_populate_record(t, prior)
  returning t.*
$$;
revoke all on function public.edit_persona_links(uuid,jsonb,jsonb) from public, anon;
grant execute on function public.edit_persona_links(uuid,jsonb,jsonb) to authenticated;

create or replace function public.edit_messages(record_id uuid, patch jsonb, prior jsonb)
returns setof public.messages language sql volatile security invoker
set search_path = '' as $$
  with inputs as (
    select case when patch ? 'posted_at' then patch || jsonb_build_object(
      'posted_at', public.dataset_posting_time(patch->>'posted_at')) else patch end as changes,
      case when prior ? 'posted_at' then prior || jsonb_build_object(
      'posted_at', public.dataset_posting_time(prior->>'posted_at')) else prior end as expected
  )
  update public.messages as t
  set (posted_at, url, excerpt, is_pgp_signed, signing_key_id, metadata) =
    (select posted_at, url, excerpt, is_pgp_signed, signing_key_id, metadata from jsonb_populate_record(t, inputs.changes))
  from inputs
  where t.id = record_id and t is not distinct from jsonb_populate_record(t, inputs.expected)
  returning t.*
$$;
revoke all on function public.edit_messages(uuid,jsonb,jsonb) from public, anon;
grant execute on function public.edit_messages(uuid,jsonb,jsonb) to authenticated;

create or replace function public.edit_pgp_keys(record_id uuid, patch jsonb, prior jsonb)
returns setof public.pgp_keys language sql volatile security invoker
set search_path = '' as $$
  update public.pgp_keys as t
  set (armored_key) =
    (select armored_key from jsonb_populate_record(t, patch))
  where t.id = record_id and t is not distinct from jsonb_populate_record(t, prior)
  returning t.*
$$;
revoke all on function public.edit_pgp_keys(uuid,jsonb,jsonb) from public, anon;
grant execute on function public.edit_pgp_keys(uuid,jsonb,jsonb) to authenticated;

-- Match the whitespace removed by ECMAScript String.trim on normalized fields.
create or replace function public.dataset_name(value text) returns boolean
language sql immutable strict parallel safe set search_path = '' as $$
  select value <> '' and value = btrim(value,
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
$$;
create or replace function public.dataset_aliases(value text[]) returns boolean
language sql immutable strict parallel safe set search_path = '' as $$
  select coalesce(array_ndims(value), 1) = 1 and not exists
    (select from unnest(value) alias where public.dataset_name(alias) is not true)
$$;
create or replace function public.dataset_url(value text) returns boolean
language sql immutable strict parallel safe set search_path = '' as $$
  select parts is not null and length(parts[2]) <= 253 and coalesce(parts[5]::integer,0) <= 65535
  from (select regexp_match(value,
    '^https?://([^/?#@[:space:]]+@)?(([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})(?::([0-9]{1,5}))?([/?#][^[:space:]]*)?$', 'i') parts) parsed
$$;
create or replace function public.dataset_json(value jsonb, depth integer) returns boolean
language plpgsql immutable strict parallel safe set search_path = '' as $$
begin
  if depth > 32 then return false; end if;
  if jsonb_typeof(value) = 'object' then
    return not exists (select from jsonb_each(value) kv where
      kv.key in ('constructor','prototype','__proto__') or not public.dataset_json(kv.value,depth+1));
  elsif jsonb_typeof(value) = 'array' then
    return not exists (select from jsonb_array_elements(value) item where not public.dataset_json(item,depth+1));
  end if;
  return true;
end
$$;
revoke all on function public.dataset_name(text), public.dataset_aliases(text[]),
  public.dataset_url(text), public.dataset_json(jsonb,integer) from public, anon;
grant execute on function public.dataset_name(text), public.dataset_aliases(text[]),
  public.dataset_url(text), public.dataset_json(jsonb,integer) to authenticated, service_role;

-- Validate without rewriting history. A nonconforming installation rolls back under psql -1.
do $$
declare spec record;
begin
  for spec in select * from (values
    ('threat_actors', 'public.dataset_name(name) and public.dataset_aliases(aliases)'),
    ('personas', 'public.dataset_name(handle) and public.dataset_name(platform)
      and public.dataset_url(profile_url) is not false and public.dataset_url(avatar_source_url) is not false
      and (first_seen is null or first_seen between date ''0001-01-01'' and date ''9999-12-31'')
      and (last_seen is null or last_seen between date ''0001-01-01'' and date ''9999-12-31'')'),
    ('pgp_keys', 'fingerprint ~ ''^([0-9A-F]{40}|[0-9A-F]{64})$'''),
    ('persona_pgp_keys', 'public.dataset_url(proof_url)'),
    ('persona_links', 'public.dataset_name(rationale) and public.dataset_url(evidence_url) is not false'),
    ('messages', 'jsonb_typeof(metadata) = ''object'' and public.dataset_json(metadata,1)
      and public.dataset_url(url) is not false and posted_at >= timestamptz ''0001-01-01 00:00:00+00''
      and posted_at < timestamptz ''10000-01-01 00:00:00+00'''),
    ('profiles', 'public.dataset_name(username)')
  ) as rules(tbl, expression)
  loop
    if not exists (select from pg_constraint where conrelid=format('public.%I',spec.tbl)::regclass
      and conname='dataset_input_format') then
      execute format('alter table public.%I add constraint dataset_input_format check (%s) not valid',spec.tbl,spec.expression);
    end if;
    execute format('alter table public.%I validate constraint dataset_input_format',spec.tbl);
  end loop;
end
$$;

-- A batch of valid natural keys can also be larger than an HTTP request URL.
create or replace function public.lookup_import_keys(wanted jsonb)
returns table(kind text, first_value text, second_value text, id uuid)
language sql stable security invoker set search_path = '' as $$
  with requests as (select value k from jsonb_array_elements(wanted))
  select 'actor', a.name, null::text, a.id from requests
    join public.threat_actors a on k->>'kind'='actor' and a.name=k->>'name'
  union all
  select 'persona', p.platform, p.handle, p.id from requests
    join public.personas p on k->>'kind'='persona' and p.platform=k->>'platform' and p.handle=k->>'handle'
  union all
  select 'pgp', f.fingerprint, null::text, f.id from requests
    join public.pgp_keys f on k->>'kind'='pgp' and f.fingerprint=k->>'fingerprint'
$$;
revoke all on function public.lookup_import_keys(jsonb) from public, anon;
grant execute on function public.lookup_import_keys(jsonb) to authenticated;
notify pgrst, 'reload schema';
