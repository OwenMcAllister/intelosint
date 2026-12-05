-- Serialize competing imports for one persona. Collector upserts remain ordinary writes.
create or replace function public.import_message(persona uuid, evidence jsonb)
returns setof public.messages language plpgsql volatile security invoker
set search_path = '' as $$
declare
  posting timestamptz := (evidence->>'posted_at')::timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended(persona::text, 0));
  if exists (select from public.messages m where m.persona_id = persona
    and date_trunc('milliseconds', m.posted_at) = date_trunc('milliseconds', posting)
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
notify pgrst, 'reload schema';
