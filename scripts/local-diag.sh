#!/usr/bin/env bash
# BigZoo-OS local diagnostic (run: pnpm local:diag). Prints no secret value: only "défini/VIDE" for secrets,
# the value of on/off switches, and row counts.
set -u
: "${DATABASE_URL:?run through pnpm local:diag (loads .env)}"

echo "== Variables secrètes (présence seulement)"
for v in DATABASE_URL HOME_CONSO_API_TOKEN HOME_CONSO_API_PRM RIOT_API_KEY CHESSCOM_CONTACT; do
  if [ -n "${!v:-}" ]; then echo "$v=défini"; else echo "$v=VIDE"; fi
done

echo "== Interrupteurs et chemins"
for v in EXTERNAL_INTEGRATIONS_SAFE_MODE HOME_ENERGY_SYNC_ENABLED HOME_LOAD_CURVE_ENABLED COLLECTOR_ENABLED \
         RIOT_API_KEY_TYPE RIFT_NORMALIZER_ENABLED CHESS_ANALYSIS_ENABLED CHESS_CORE_BIN CHESS_ENGINE_PATH \
         RELIABILITY_ENABLED; do
  echo "$v=${!v:-<absent>}"
done
for v in CHESS_CORE_BIN CHESS_ENGINE_PATH; do
  p="${!v:-}"; [ -n "$p" ] && { [ -x "$p" ] && echo "$v exécutable: oui" || echo "$v exécutable: NON ($p)"; }
done

if ! command -v psql >/dev/null; then
  echo "== psql absent: brew install libpq && brew link --force libpq, puis relancer"; exit 0
fi

q() { psql "$DATABASE_URL" -X -q -t -A -F ' | ' -c "$1" 2>&1 | sed 's#postgres[^ ]*@#<url>@#g'; }

echo "== Migrations appliquées (attendu: 61, dont 0054 à 0060)"
q "select count(*) from drizzle.__drizzle_migrations;"
echo "== Tables BigZoo-OS présentes"
q "select t, to_regclass('public.'||t) is not null from unnest(array['ingest_raw_document','ingest_target','home_energy_daily_reading','home_tariff_version','rift_match','rift_owner_settings','chess_game','chess_settings','integration_run']) t;"
echo "== Cibles du collecteur"
q "select provider, target_key, enabled from ingest_target;"
echo "== Documents collectés (total | traités)"
q "select provider, count(*), count(processed_at) from ingest_raw_document group by 1;"
echo "== Dernier passage du collecteur"
q "select provider, cursor->>'status', cursor->>'finishedAt', cursor->>'keyType' from ingest_cursor where scope_key = 'run:last';"
echo "== Données par domaine"
q "select 'maison jours', count(*) from home_energy_daily_reading union all select 'maison synchros', count(*) from home_energy_sync_run union all select 'rift parties', count(*) from rift_match union all select 'chess parties', count(*) from chess_game union all select 'chess analyses', count(*) from chess_analysis;"
echo "== Dernière synchro Maison"
q "select status, trigger, error_code, started_at from home_energy_sync_run order by started_at desc limit 3;"
