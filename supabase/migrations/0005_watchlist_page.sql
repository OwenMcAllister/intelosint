begin;
create or replace function public.watchlist_page(sort_by text, requested_offset integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  with watched as materialized (
    select w.created_at, w.note, a.id, a.name, a.aliases, a.motivation, a.summary,
      a.created_at as actor_created, coalesce(a.updated_at,a.created_at) as updated_at,
      greatest(coalesce(a.updated_at,a.created_at),
        case when sort_by='activity' then (select max(p.last_seen)::timestamptz from public.personas p where p.actor_id=a.id) end,
        case when sort_by='activity' then (select max(m.posted_at) from public.messages m join public.personas p on p.id=m.persona_id where p.actor_id=a.id) end) as latest
    from public.watchlist w join public.threat_actors a on a.id=w.actor_id where w.user_id=auth.uid()
  ), bounds as (
    select count(*) as total, least(greatest(requested_offset,0)/10, greatest(count(*)-1,0)/10)*10 as start from watched
  ), page as (
    select w.*, row_number() over(order by case when sort_by='added' then created_at when sort_by='activity' then latest end desc, name,id) as pos
    from watched w order by pos offset (select start from bounds) limit 10
  )
  select jsonb_build_object('total',total,'offset',start,'entries',coalesce((
    select jsonb_agg(jsonb_build_object('created_at',w.created_at,'note',w.note,'actor',
      jsonb_build_object('id',w.id,'name',w.name,'motivation',w.motivation,'summary',w.summary,'aliases',w.aliases,
        'created_at',w.actor_created,'updated_at',w.updated_at,'on_watchlist',true,
        'persona_count',(select count(*) from public.personas p where p.actor_id=w.id)),
      'activity',coalesce((select jsonb_agg(event order by event_date desc, kind, event_id) from (
        (select m.posted_at as event_date, 'message' as kind,m.id as event_id,jsonb_build_object('kind','message','id',m.id,'date',m.posted_at,
           'message',jsonb_build_object('excerpt',m.excerpt,'url',m.url),'persona',jsonb_build_object('id',p.id,'handle',p.handle,'platform',p.platform)) as event
         from public.messages m join public.personas p on p.id=m.persona_id where p.actor_id=w.id order by m.posted_at desc,m.id limit 3)
        union all
        (select p.last_seen::timestamptz,'seen',p.id,jsonb_build_object('kind','seen','id',p.id,'date',p.last_seen,
           'persona',jsonb_build_object('id',p.id,'handle',p.handle,'platform',p.platform))
         from public.personas p where p.actor_id=w.id and p.last_seen is not null order by p.last_seen desc,p.id limit 3)
      ) events),'[]'::jsonb)) order by pos) from page w),'[]'::jsonb)) from bounds
$$;
revoke all on function public.watchlist_page(text,integer) from public,anon;
grant execute on function public.watchlist_page(text,integer) to authenticated;
notify pgrst,'reload schema';
commit;
