-- Only imports request deduplication. Use the already typed NEW row under caller RLS.
create or replace function public.check_message_import() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if (nullif(current_setting('request.headers',true),'')::jsonb ->> 'x-deduplicate-message') = 'true' then
    perform pg_advisory_xact_lock(hashtextextended(new.persona_id::text, 0));
    if exists (select from public.messages m where m.persona_id = new.persona_id
      and m.posted_at = new.posted_at and coalesce(m.url,'') = coalesce(new.url,'')
      and coalesce(m.excerpt,'') = coalesce(new.excerpt,'')) then
      raise unique_violation using message = 'Matching message exists';
    end if;
  end if;
  return new;
end
$$;
create or replace trigger check_message_import before insert on public.messages
for each row execute function public.check_message_import();
drop function if exists public.import_message(uuid,jsonb);
notify pgrst, 'reload schema';
