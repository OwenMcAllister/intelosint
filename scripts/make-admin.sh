#!/usr/bin/env bash
set -eu
docker exec -i supabase_db_intelosint psql -U postgres -v ON_ERROR_STOP=1 -v email="${1:?Supply the local account email}" <<'SQL'
update public.profiles set is_admin=true where id=(select id from auth.users where email=:'email') returning username;
\if :ROW_COUNT
\else
\echo No matching account.
\quit 1
\endif
SQL
