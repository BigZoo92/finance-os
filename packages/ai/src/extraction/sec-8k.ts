/**
 * Deterministic 8-K classifier: the EDGAR `items` field of a current report
 * (Form 8-K, General Instruction B and Items 1.01–9.01, in force since
 * 2004-08-23; Item 1.05 since 2023-12-18) mapped to typed events. It reads
 * structured metadata only, so it is the first tier of the router: no model,
 * no cost, and its output is a primary-source statement (method `parser`).
 *
 * Reports filed before 2004-08-23 used integer items (1–12, with 9 and 12
 * added in 2002–2003); they are mapped to the current item that replaced
 * them and flagged `legacy`. Item 9.01 (financial statements and exhibits)
 * describes attachments, not an event. Unknown codes are reported, never
 * guessed.
 */

export const SEC_8K_EXTRACTOR_VERSION = 'sec-8k-items-v1'
export const SEC_8K_SCHEMA_VERSION = 'sec-8k-events-1'

export type Sec8kEventType =
  | 'material_agreement'
  | 'agreement_terminated'
  | 'bankruptcy'
  | 'mine_safety'
  | 'cybersecurity_incident'
  | 'acquisition_or_disposition'
  | 'results_of_operations'
  | 'direct_financial_obligation'
  | 'obligation_triggered'
  | 'exit_costs'
  | 'material_impairment'
  | 'delisting_notice'
  | 'unregistered_equity_sale'
  | 'security_holder_rights_modified'
  | 'auditor_change'
  | 'non_reliance_restatement'
  | 'change_in_control'
  | 'officer_director_change'
  | 'charter_or_fiscal_year_change'
  | 'benefit_plan_trading_suspension'
  | 'code_of_ethics_change'
  | 'shell_status_change'
  | 'shareholder_vote'
  | 'shareholder_nominations'
  | 'abs_event'
  | 'regulation_fd_disclosure'
  | 'other_event'

/** Current items (Form 8-K as amended through 2023) and the event each one reports. */
export const SEC_8K_ITEMS: Readonly<Record<string, { type: Sec8kEventType; label: string }>> = {
  '1.01': { type: 'material_agreement', label: 'Entry into a Material Definitive Agreement' },
  '1.02': {
    type: 'agreement_terminated',
    label: 'Termination of a Material Definitive Agreement',
  },
  '1.03': { type: 'bankruptcy', label: 'Bankruptcy or Receivership' },
  '1.04': { type: 'mine_safety', label: 'Mine Safety - Reporting of Shutdowns and Patterns' },
  '1.05': { type: 'cybersecurity_incident', label: 'Material Cybersecurity Incidents' },
  '2.01': {
    type: 'acquisition_or_disposition',
    label: 'Completion of Acquisition or Disposition of Assets',
  },
  '2.02': {
    type: 'results_of_operations',
    label: 'Results of Operations and Financial Condition',
  },
  '2.03': {
    type: 'direct_financial_obligation',
    label: 'Creation of a Direct Financial Obligation',
  },
  '2.04': {
    type: 'obligation_triggered',
    label: 'Triggering Events That Accelerate or Increase a Direct Financial Obligation',
  },
  '2.05': { type: 'exit_costs', label: 'Costs Associated with Exit or Disposal Activities' },
  '2.06': { type: 'material_impairment', label: 'Material Impairments' },
  '3.01': {
    type: 'delisting_notice',
    label: 'Notice of Delisting or Failure to Satisfy a Continued Listing Rule',
  },
  '3.02': { type: 'unregistered_equity_sale', label: 'Unregistered Sales of Equity Securities' },
  '3.03': {
    type: 'security_holder_rights_modified',
    label: 'Material Modification to Rights of Security Holders',
  },
  '4.01': {
    type: 'auditor_change',
    label: "Changes in Registrant's Certifying Accountant",
  },
  '4.02': {
    type: 'non_reliance_restatement',
    label: 'Non-Reliance on Previously Issued Financial Statements',
  },
  '5.01': { type: 'change_in_control', label: 'Changes in Control of Registrant' },
  '5.02': {
    type: 'officer_director_change',
    label: 'Departure or Election of Directors or Officers; Compensatory Arrangements',
  },
  '5.03': {
    type: 'charter_or_fiscal_year_change',
    label: 'Amendments to Articles of Incorporation or Bylaws; Change in Fiscal Year',
  },
  '5.04': {
    type: 'benefit_plan_trading_suspension',
    label: "Temporary Suspension of Trading Under Registrant's Employee Benefit Plans",
  },
  '5.05': {
    type: 'code_of_ethics_change',
    label: "Amendments to the Registrant's Code of Ethics, or Waiver",
  },
  '5.06': { type: 'shell_status_change', label: 'Change in Shell Company Status' },
  '5.07': {
    type: 'shareholder_vote',
    label: 'Submission of Matters to a Vote of Security Holders',
  },
  '5.08': { type: 'shareholder_nominations', label: 'Shareholder Director Nominations' },
  '6.01': { type: 'abs_event', label: 'ABS Informational and Computational Material' },
  '6.02': { type: 'abs_event', label: 'Change of Servicer or Trustee' },
  '6.03': { type: 'abs_event', label: 'Change in Credit Enhancement or Other External Support' },
  '6.04': { type: 'abs_event', label: 'Failure to Make a Required Distribution' },
  '6.05': { type: 'abs_event', label: 'Securities Act Updating Disclosure' },
  '6.06': { type: 'abs_event', label: 'Static Pool' },
  '7.01': { type: 'regulation_fd_disclosure', label: 'Regulation FD Disclosure' },
  '8.01': { type: 'other_event', label: 'Other Events' },
}

/** Items of reports filed before 2004-08-23 and the current item that replaced each one. */
export const SEC_8K_LEGACY_ITEMS: Readonly<Record<string, string>> = {
  '1': '5.01',
  '2': '2.01',
  '3': '1.03',
  '4': '4.01',
  '5': '8.01',
  '6': '5.02',
  '8': '5.03',
  '9': '7.01',
  '10': '5.05',
  '11': '5.04',
  '12': '2.02',
}

/** Items that describe the report, not an event: exhibits (9.01) and legacy exhibits (7). */
const NON_EVENT_ITEMS = new Set(['9.01', '7'])

export type Sec8kEvent = {
  readonly item: string
  readonly type: Sec8kEventType
  readonly label: string
  readonly legacy: boolean
}

export type Sec8kClassification = {
  /** A current report (8-K or 8-K/A); other forms carry no item events. */
  readonly currentReport: boolean
  readonly amendment: boolean
  readonly events: readonly Sec8kEvent[]
  readonly unknownItems: readonly string[]
}

const normaliseItem = (raw: string) => {
  const token = raw.replace(/^item\s*/i, '').trim()
  if (/^\d{1,2}$/.test(token)) return { code: String(Number(token)), legacy: true }
  const match = token.match(/^(\d)\.(\d{1,2})$/)
  if (!match) return { code: token, legacy: false }
  return { code: `${match[1]}.${(match[2] ?? '').padStart(2, '0')}`, legacy: false }
}

export const classify8kItems = (input: {
  form: string
  items: string | null
}): Sec8kClassification => {
  const form = input.form.trim().toUpperCase()
  const currentReport = form === '8-K' || form === '8-K/A'
  if (!currentReport) return { currentReport, amendment: false, events: [], unknownItems: [] }
  const events: Sec8kEvent[] = []
  const unknownItems: string[] = []
  const seen = new Set<string>()
  for (const raw of (input.items ?? '').split(/[,;\s]+/).filter(Boolean)) {
    const { code, legacy } = normaliseItem(raw)
    if (NON_EVENT_ITEMS.has(code)) continue
    const current = legacy ? SEC_8K_LEGACY_ITEMS[code] : code
    const spec = current ? SEC_8K_ITEMS[current] : undefined
    if (!current || !spec) {
      unknownItems.push(raw)
      continue
    }
    if (seen.has(current)) continue
    seen.add(current)
    events.push({ item: current, type: spec.type, label: spec.label, legacy })
  }
  return { currentReport, amendment: form === '8-K/A', events, unknownItems }
}
