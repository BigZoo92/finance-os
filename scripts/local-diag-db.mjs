#!/usr/bin/env node
/**
 * Database part of `pnpm local:diag`: migrations, BigZoo-OS tables, collector targets and
 * runs, row counts per domain. Uses the repository's own `postgres` client (no psql needed)
 * and prints no secret: connection errors are reduced to their code.
 */
import { createRequire } from 'node:module'

const require = createRequire(new URL('../packages/db/package.json', import.meta.url))
const postgres = require('postgres')

const url = process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL absent: run through pnpm local:diag')
  process.exit(2)
}

const sql = postgres(url, { max: 1, connect_timeout: 5, idle_timeout: 1, onnotice: () => {} })

const section = async (title, query) => {
  console.log(`== ${title}`)
  try {
    const rows = await sql.unsafe(query)
    if (rows.length === 0) console.log('(aucune ligne)')
    for (const row of rows)
      console.log(
        Object.values(row)
          .map(v => (v === null ? '∅' : String(v)))
          .join(' | ')
      )
  } catch (error) {
    console.log(
      `erreur: ${error.code ?? error.name}${error.code === '42P01' ? ' (table absente: migration non appliquée)' : ''}`
    )
  }
}

try {
  await section(
    'Migrations appliquées (attendu: 61)',
    'select count(*) as total from drizzle.__drizzle_migrations'
  )
  await section(
    'Tables BigZoo-OS (t = présente)',
    `select t, to_regclass('public.'||t) is not null as present from unnest(array[
      'ingest_raw_document','ingest_target','ingest_cursor','home_energy_daily_reading',
      'home_energy_sync_run','home_tariff_version','rift_match','rift_owner_settings',
      'chess_game','chess_settings','integration_run']) t`
  )
  await section('Cibles du collecteur', 'select provider, target_key, enabled from ingest_target')
  await section(
    'Documents collectés (fournisseur | total | traités)',
    'select provider, count(*) as total, count(processed_at) as traites from ingest_raw_document group by 1'
  )
  await section(
    'Dernier passage du collecteur (fournisseur | statut | fin | clé)',
    `select provider, cursor->>'status' as statut, cursor->>'finishedAt' as fin, cursor->>'keyType' as cle
     from ingest_cursor where scope_key = 'run:last'`
  )
  await section(
    'Données par domaine',
    `select 'maison jours' as domaine, count(*) as total from home_energy_daily_reading
     union all select 'maison synchros' as domaine, count(*) as total from home_energy_sync_run
     union all select 'rift parties' as domaine, count(*) as total from rift_match
     union all select 'chess parties' as domaine, count(*) as total from chess_game
     union all select 'chess analyses' as domaine, count(*) as total from chess_analysis`
  )
  await section(
    'Dernières synchros Maison (statut | déclencheur | code | début)',
    'select status, trigger, error_code, started_at from home_energy_sync_run order by started_at desc limit 3'
  )
} catch (error) {
  console.log(`connexion impossible: ${error.code ?? error.name}`)
} finally {
  await sql.end({ timeout: 1 })
}
