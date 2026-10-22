import type { DeterministicExtractor } from './router'
import { classify8kItems, SEC_8K_EXTRACTOR_VERSION, SEC_8K_SCHEMA_VERSION } from './sec-8k'
import type { ExtractionTaskName } from './types'

/** 8-K events from the EDGAR `items` metadata: applies only when the document carries it. */
export const sec8kItemsExtractor: DeterministicExtractor = {
  extractorVersion: SEC_8K_EXTRACTOR_VERSION,
  schemaVersion: SEC_8K_SCHEMA_VERSION,
  applies: document =>
    document.kind === 'sec_filing' &&
    typeof document.fields?.form === 'string' &&
    typeof document.fields.items === 'string',
  run: document =>
    classify8kItems({ form: document.fields?.form ?? '', items: document.fields?.items ?? null }),
}

export const DETERMINISTIC_EXTRACTORS: Partial<Record<ExtractionTaskName, DeterministicExtractor>> =
  { sec_8k_events: sec8kItemsExtractor }
