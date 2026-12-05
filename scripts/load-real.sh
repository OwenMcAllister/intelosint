#!/usr/bin/env bash
set -eu
dump=${DATASET_DUMP:-../dataset-data.sql}
if [[ -f "$dump" ]]; then
  docker exec -i supabase_db_intelosint psql -1 -U postgres -v ON_ERROR_STOP=1 < "$dump"
else
  echo "Local dataset dump is absent."
fi
