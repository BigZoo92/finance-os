import type { IsoDate, IsoInstant } from '@finance-os/finance-engine/market'
import type { RawPayload } from './http'

/** Normalised records of one fetch and the exact payloads they were parsed from. */
export type FetchResult<T> = {
  records: T[]
  payloads: RawPayload[]
}

/**
 * One SEC EDGAR filing. `availableAt` is the EDGAR acceptance instant (the
 * filing is public from then on; dissemination follows within minutes).
 */
export type FilingRecord = {
  cik: string
  accessionNumber: string
  form: string
  filingDate: IsoDate
  reportDate: IsoDate | null
  primaryDocument: string | null
  /** 8-K item numbers (`2.02,9.01`); empty for other forms. */
  items: string
  isXbrl: boolean
  availableAt: IsoInstant
  recordedAt: IsoInstant
  source: 'sec_edgar'
}
