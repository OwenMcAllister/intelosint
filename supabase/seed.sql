do $$
declare
  actor uuid;
  shared_key uuid;
  accounts uuid[] := '{}';
  person uuid;
  motive public.actor_motivation;
  kind public.link_type;
  i integer;
begin
  foreach motive in array enum_range(null::public.actor_motivation) loop
    insert into public.threat_actors(name,aliases,motivation,updated_at)
      values('Fixture Group ' || initcap(motive::text),array['Fixture ' || motive::text],motive,now())
      returning id into actor;
  end loop;
  for i in 1..17 loop
    person := gen_random_uuid();
    insert into public.personas(id,actor_id,platform,handle,updated_at)
      values(person,case when i<=16 then actor end,'Fixture Forum','fixture-user-' || i,now());
    accounts := array_append(accounts,person);
  end loop;
  insert into public.pgp_keys(fingerprint) values(repeat('FA',20)) returning id into shared_key;
  insert into public.persona_pgp_keys(persona_id,pgp_key_id,proof)
    select p,shared_key,'posted_on_profile' from unnest(accounts[1:2]) p;
  i := 1;
  foreach kind in array enum_range(null::public.link_type) loop
    insert into public.persona_links(source_persona_id,target_persona_id,link_type,rationale)
      values(accounts[i],accounts[17],kind,'Synthetic fixture evidence');
    i := i+1;
  end loop;
  insert into public.messages(persona_id,posted_at,excerpt,is_pgp_signed,signing_key_id)
    values(accounts[1],now(),'Synthetic signed fixture.',true,shared_key);
end $$;
