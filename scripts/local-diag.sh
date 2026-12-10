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

node scripts/local-diag-db.mjs
