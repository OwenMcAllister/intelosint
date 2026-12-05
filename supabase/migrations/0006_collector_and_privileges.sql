begin;
set local lock_timeout = '5s';
-- PostgREST assumes authenticated for signed-in writes. The collector connects
-- as postgres and preserves independent evidence even for identical endpoints.
create or replace trigger guard_persona_link before insert or update of source_persona_id,target_persona_id,link_type
on public.persona_links for each row when (current_user = 'authenticated')
execute function public.guard_persona_link();

alter default privileges for role postgres in schema public revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from public, anon, authenticated;
alter default privileges for role postgres in schema public revoke all on routines from public, anon, authenticated;
alter default privileges for role postgres revoke execute on routines from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke execute on function public.guard_persona_link(), public.is_admin(), public.rls_auto_enable(),
 public.ensure_profile(uuid,text), public.handle_new_user(), public.username_taken(text),
 public.matching_actors(text), public.matching_personas(text), public.activity_time(public.threat_actors),
 public.graph_personas(public.threat_actors), public.watchlist_page(text,integer) from public, anon, authenticated;
grant execute on function public.username_taken(text) to anon, authenticated;
grant execute on function public.is_admin(), public.matching_actors(text), public.matching_personas(text),
 public.activity_time(public.threat_actors), public.graph_personas(public.threat_actors),
 public.watchlist_page(text,integer) to authenticated;
grant update(armored_key) on public.pgp_keys to authenticated;
grant update(posted_at,url,excerpt,is_pgp_signed,signing_key_id,metadata) on public.messages to authenticated;
notify pgrst, 'reload schema';
commit;
