-- Literal substring matching avoids interpolating user text into filter syntax.
create or replace function public.matching_actors(term text)
returns setof public.threat_actors language sql stable security invoker set search_path = '' as $$
  select a.* from public.threat_actors a
  where strpos(lower(a.name), lower(term)) > 0 or exists
    (select from unnest(a.aliases) alias where strpos(lower(alias), lower(term)) > 0);
$$;

create or replace function public.matching_personas(term text)
returns setof public.personas language sql stable security invoker set search_path = '' as $$
  select p.* from public.personas p where strpos(lower(p.handle), lower(term)) > 0;
$$;

create or replace function public.activity_time(a public.threat_actors)
returns timestamptz language sql immutable security invoker set search_path = '' as $$
  select coalesce(a.updated_at,a.created_at);
$$;

create or replace function public.graph_personas(a public.threat_actors)
returns setof public.personas language sql stable security invoker set search_path = '' as $$
  select p.* from public.personas p where p.actor_id = a.id or
    (p.actor_id is null and exists (
      select from public.persona_links l join public.personas own on own.actor_id = a.id
      where (l.source_persona_id,l.target_persona_id) in ((own.id,p.id),(p.id,own.id))
    ));
$$;

create or replace function public.guard_persona_link() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  a uuid := least(new.source_persona_id,new.target_persona_id);
  b uuid := greatest(new.source_persona_id,new.target_persona_id);
begin
  if tg_op = 'UPDATE' and (old.source_persona_id,old.target_persona_id,old.link_type)
    = (new.source_persona_id,new.target_persona_id,new.link_type) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(a::text || b::text || new.link_type::text,0));
  if exists (select from public.persona_links l where l.link_type = new.link_type
    and l.id <> new.id and (l.source_persona_id,l.target_persona_id) in ((a,b),(b,a))) then
    raise unique_violation using message = 'Link already exists';
  end if;
  return new;
end;
$$;
create or replace trigger guard_persona_link before insert or update of source_persona_id,target_persona_id,link_type
on public.persona_links for each row execute function public.guard_persona_link();

create or replace view public.platform_counts with (security_invoker = true) as
select platform, count(*) as count from public.personas group by platform;
create or replace view public.motivation_counts with (security_invoker = true) as
select motivation, count(*) as count from public.threat_actors group by motivation;
grant select on public.platform_counts, public.motivation_counts to authenticated;
notify pgrst, 'reload schema';
