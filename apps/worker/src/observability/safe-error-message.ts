import { safeLedgerErrorFields } from '../ledger/writer'

const MAX_LENGTH = 2000

/**
 * Error text safe to log and to persist on sync rows. Drizzle query errors
 * embed the SQL and its parameters (amounts, labels, IBANs) in `message`, so
 * for them only SQLSTATE-level fields are kept.
 */
export const toSafeErrorMessage = (error: unknown) => {
  if (
    error instanceof Error &&
    ('query' in error || 'params' in error || error.message.startsWith('Failed query'))
  ) {
    const fields = safeLedgerErrorFields(error)
    return `DATABASE_ERROR ${Object.entries(fields)
      .map(([key, value]) => `${key}=${value}`)
      .join(' ')}`
  }
  const raw = error instanceof Error ? error.message : String(error)
  return raw.length > MAX_LENGTH ? raw.slice(0, MAX_LENGTH) : raw
}
