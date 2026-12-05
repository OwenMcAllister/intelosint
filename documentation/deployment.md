# Hosted database deployment

Use the hosted deployment identity that owns the existing public objects and has the required auth/storage permissions. Confirm PITR or a restorable backup including auth, storage metadata, and ACLs. Capture the starting timestamp and a schema-only pg_dump including ACLs before each migration. Keep the matching application revision and the old SQL definitions. Take the short DDL window between collector pushes, with writes quiesced for consistent counts. Use ON_ERROR_STOP=1 and a five-second session lock_timeout. Retry a rolled-back step in a quiet window if locks time out.

Use the dashboard Connect dialog to obtain the direct or session-mode database connection. Set PGHOST, PGPORT, PGDATABASE and PGUSER for that target, supply credentials through your local password manager or pgpass, and require TLS. Check the hostname against the intended project. Apply each numbered file from the repository root using the following command, substituting the actual file path. Stop after any error.

```sh
migration=supabase/migrations/0003_dataset_reads.sql
PGOPTIONS='-c lock_timeout=5s' psql -X -1 -v ON_ERROR_STOP=1 -f "$migration"
```

For a fresh project using the Supabase CLI instead, run `npx supabase login`, then `npx supabase link --project-ref "$PROJECT_REF"` with the reference from the intended dashboard. Compare the linked target and the pending sequence with `npx supabase db push --dry-run` before `npx supabase db push`. Keep the backup, write pause, and verification steps for either method.

On an existing baseline run the [hosted preflight](hosted-preflight.sql) first. Check visibility of every auth user, auth trigger and storage policy ownership, private bucket settings, and creator defaults for postgres and supabase_admin. Have the platform owner reconcile independent defaults. Validate the recovery point and the actual collector role before releasing writes.

1. 0001_baseline.sql is the reconciled live baseline. Verify the catalog and migration history. Apply only for fresh infrastructure with Supabase auth/storage initialized.
2. 0002_align_with_docs.sql aligns constraints, backfills profiles and provisions profile avatars.
3. 0003_dataset_reads.sql adds invoker helpers, views and the link guard. Wrap the file in one transaction (psql -1).
4. 0004_harden_privileges.sql restricts grants and validates usernames and observation ranges.
5. 0005_watchlist_page.sql installs the caller-scoped watchlist RPC.
6. 0006_collector_and_privileges.sql scopes the guard, corrects defaults for postgres, and grants column updates subject to admin RLS. Keep writes paused through the next step.
7. 0007_import_message.sql installs the invoker RPC for imports. Ordinary collector upserts continue to use their existing message IDs. Confirm duplicate imports return a conflict, and importing the former content of a corrected message succeeds with a fresh ID.

8. 0008_editor_and_import.sql compares import identities at microsecond precision. Fractional digits after the sixth are discarded before conversion. The editor RPCs compare prior typed fields atomically under caller RLS. Import lookups send batches of natural keys in the request body. Field checks validate existing rows in the deployment transaction. If a check fails, identify the affected rows in a scratch restore before retrying. Verify a long note can be corrected and a stale correction returns 409. Replay collector upserts before releasing writes.
9. 0009_message_insert.sql removes the import RPC. Deploy the matching application with this migration. The message insert trigger serializes import duplicate checks under caller RLS. Ordinary collector upserts do not request duplicate checks.

Run the following before and after the migration sequence as postgres in psql. Save results separately. Six dataset counts should agree; 0002 may increase profiles during backfill. The trigger predicate should reference authenticated after 0006. All three new checks should exist and be validated. Inspect any unexpected constraint definition before continuing.

```sql
select version(), current_user;
select format('select %L as relation, count(*) from %I.%I',tablename,schemaname,tablename)
from pg_tables where schemaname='public' order by tablename \gexec
select conrelid::regclass,conname,convalidated,pg_get_constraintdef(oid)
from pg_constraint where connamespace='public'::regnamespace order by 1,2;
select tgrelid::regclass,tgname,tgenabled,pg_get_triggerdef(oid)
from pg_trigger where not tgisinternal and
(tgrelid='auth.users'::regclass or tgrelid in
(select oid from pg_class where relnamespace='public'::regnamespace)) order by 1,2;
select count(*) as duplicate_groups,sum(n) as involved_rows from
(select count(*) n from public.persona_links group by least(source_persona_id,target_persona_id),
greatest(source_persona_id,target_persona_id),link_type having count(*)>1) d;
select pg_get_userbyid(defaclrole),defaclnamespace,defaclobjtype,defaclacl
from pg_default_acl order by 1,2,3;
select p.oid::regprocedure,r,has_function_privilege(r,p.oid,'execute') as effective_execute
from pg_proc p cross join unnest(array['anon','authenticated']) r
where p.pronamespace='public'::regnamespace order by 1,2;
select c.oid::regclass,r,has_table_privilege(r,c.oid,'truncate') as can_truncate
from pg_class c cross join unnest(array['anon','authenticated']) r
where c.relnamespace='public'::regnamespace and c.relkind='r' order by 1,2;
select r,has_column_privilege(r,'public.pgp_keys','armored_key','update') as armor,
has_column_privilege(r,'public.pgp_keys','fingerprint','update') as fingerprint,
has_column_privilege(r,'public.messages','metadata','update') as metadata
from unnest(array['anon','authenticated']) r;
begin;
create sequence public.intelosint_deploy_acl_probe_seq;
create function public.intelosint_deploy_acl_probe() returns integer language sql as 'select 1';
select r,has_sequence_privilege(r,'public.intelosint_deploy_acl_probe_seq','usage,select,update') as sequence_access,
has_function_privilege(r,'public.intelosint_deploy_acl_probe()','execute') as routine_access
from unnest(array['anon','authenticated']) r;
rollback;
begin;
with existing as (
 select a.* from public.persona_links a where exists (
 select from public.persona_links b where b.id<>a.id and b.link_type=a.link_type
 and (a.source_persona_id,a.target_persona_id) in ((b.source_persona_id,b.target_persona_id),(b.target_persona_id,b.source_persona_id)))
 order by a.id limit 1
)
insert into public.persona_links select * from existing
on conflict(id) do update set source_persona_id=excluded.source_persona_id,
target_persona_id=excluded.target_persona_id,link_type=excluded.link_type,
rationale=excluded.rationale,evidence_url=excluded.evidence_url returning id;
rollback;
```

With historical duplicates the final probe must return one ID. If the preflight probe fails on an intermediate deployment, roll back the probe transaction before continuing. After 0006 both default-object probe columns must be false for both API roles. Authenticated has armored_key and metadata UPDATE, fingerprint is false. Anon has neither update. PUBLIC EXECUTE is additive, so 0006 revokes the postgres global routine default; this affects future postgres-created routines in *all* schemas. Explicitly grant intended new RPCs. Hosted supabase_admin defaults are independent. If the deployment identity cannot alter that role's defaults, have the platform owner reconcile them or explicitly revoke on objects created by that role. Do not grant the deployment user cluster membership. Review extension-owned routines separately.

### Rollback

Each transactional step that fails before commit rolls back in full. For committed changes, first pause the app and collector and capture intervening writes. Restore the pre-step checkpoint to an isolated branch/database, compare the pre-step schema/ACL dump and row counts, verify the old app and collector there, then cut over or reconcile reviewed changes. Never overwrite post-checkpoint observations. Use reverse migration order.

- **0009** To roll back, pause writes, drop the check_message_import trigger on public.messages and its trigger function, restore the 0008 import_message definition and grants, reload the PostgREST schema cache and deploy the matching app.
- **0008** Restore the previous app and the 0007 import function. Remove only the edit functions, dataset_input_format constraints and validation helpers introduced since the checkpoint. Reload the PostgREST schema cache.
- **0007** After restoring the previous app, drop public.import_message(uuid,jsonb) if introduced by this migration, or restore its prior definition and grants.
- **0006** Re-enable the previous guard with the CREATE OR REPLACE TRIGGER statement from 0003. Revoke authenticated UPDATE(armored_key) on pgp_keys and UPDATE(posted_at,url,excerpt,is_pgp_signed,signing_key_id,metadata) on messages. Restore the pre-0006 routine/sequence grants and per-creator global and public-schema defaults from the captured ACLs. Reinstating this guard also reinstates the known collector failure; keep the collector paused until a compatible guard is installed.
- **0005** With the previous app restored, drop public.watchlist_page(text,integer) if introduced by this migration; otherwise restore its captured definition and grants.
- **0004** Restore the previous definitions and search paths for is_admin, ensure_profile, handle_new_user and rls_auto_enable and the captured grants/default ACLs. Remove profiles_username_format and personas_seen_order only if they were absent at the checkpoint.
- **0003** After removing later dependencies, restore or drop guard_persona_link (trigger first, then function), matching_actors, matching_personas, graph_personas, activity_time, platform_counts and motivation_counts according to the pre-step dump. Reload PostgREST’s schema cache.
- **0002** Use checkpoint recovery for the earlier keys, foreign keys, profile backfill, avatar column, signup routines/trigger, profile storage policy and bucket. Multiple watches per user and duplicate handles across platforms can make reverse constraints impossible. Preserve new rows and objects outside the rollback target for reconciliation. Never deduplicate the live dataset to force a downgrade.
- **0001** On hosted this is a baseline marker. For a fresh install use the pre-bootstrap checkpoint, or discard the isolated installation. Do not drop a populated live schema.
