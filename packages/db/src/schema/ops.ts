import { boolean, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * Backup and restore-verification runs recorded by `scripts/db-backup.ts
 * --record` (append-only). A backup counts as usable only once a `verify`
 * run passed; production health alerts on the age of both.
 */
export const opsBackupRun = pgTable(
  'ops_backup_run',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    kind: text('kind').notNull().$type<'backup' | 'verify' | 'drill'>(),
    passed: boolean('passed').notNull(),
    dumpFile: text('dump_file').notNull(),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [index('ops_backup_run_kind_completed_idx').on(table.kind, table.completedAt)]
)
