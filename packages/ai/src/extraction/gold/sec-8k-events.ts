import type { GoldExample } from '../gold'
import type { Sec8kEventType } from '../sec-8k'

/**
 * Gold set of the 8-K event classifier (40 labelled examples).
 *
 * Provenance: constructed, not sampled from EDGAR. Each example has the
 * `form` and `items` metadata as EDGAR's submissions API formats them and a
 * short report passage written for this set; labels were assigned by hand
 * from the item definitions of Form 8-K (General Instruction B, Items
 * 1.01–9.01; Item 1.05 added by Release 33-11216, in force 2023-12-18; the
 * integer items of reports filed before 2004-08-23 per Release 33-8400).
 * It includes the cases a metadata reader can get wrong: amendments,
 * exhibits-only reports, legacy item numbers, duplicated or badly padded
 * codes, unknown codes, other forms, and one report whose `items` metadata is
 * missing (the deterministic tier cannot see its event: a known gap).
 *
 * The same examples score the model tiers on `text` (the router's
 * `sec_8k_events` task without metadata). A constructed set measures the
 * classifier's rules, not its field accuracy: field precision needs labelled
 * real filings, which the capture job accumulates.
 */

export type Sec8kGoldExample = GoldExample<Sec8kEventType> & {
  readonly form: string
  readonly items: string
  readonly text: string
  readonly note?: string
}

const example = (
  id: string,
  form: string,
  items: string,
  labels: readonly Sec8kEventType[],
  text: string,
  note?: string
): Sec8kGoldExample => ({ id, form, items, labels, text, ...(note ? { note } : {}) })

export const SEC_8K_GOLD_SET: readonly Sec8kGoldExample[] = [
  example(
    'g01',
    '8-K',
    '2.02,9.01',
    ['results_of_operations'],
    'Item 2.02 Results of Operations and Financial Condition. On October 21, 2026, the Company issued a press release announcing its financial results for the quarter ended September 30, 2026. A copy of the press release is furnished as Exhibit 99.1.'
  ),
  example(
    'g02',
    '8-K',
    '5.02',
    ['officer_director_change'],
    'Item 5.02. On October 3, 2026, the Chief Financial Officer informed the Board of Directors of her decision to resign, effective November 30, 2026, to pursue other opportunities.'
  ),
  example(
    'g03',
    '8-K',
    '1.01,2.03,9.01',
    ['material_agreement', 'direct_financial_obligation'],
    'Item 1.01 Entry into a Material Definitive Agreement. On September 29, 2026, the Company entered into a revolving credit agreement with a syndicate of lenders providing for borrowings of up to $5.0 billion. Item 2.03. The information in Item 1.01 is incorporated by reference.'
  ),
  example(
    'g04',
    '8-K',
    '1.01,1.02,2.03,9.01',
    ['material_agreement', 'agreement_terminated', 'direct_financial_obligation'],
    'The Company entered into a new five-year credit agreement (Item 1.01) and, in connection therewith, terminated its existing credit agreement dated 2021 (Item 1.02). Borrowings under the new facility constitute a direct financial obligation (Item 2.03).'
  ),
  example(
    'g05',
    '8-K',
    '5.07',
    ['shareholder_vote'],
    'Item 5.07 Submission of Matters to a Vote of Security Holders. At the annual meeting held on June 12, 2026, shareholders elected each director nominee and approved, on an advisory basis, executive compensation.'
  ),
  example(
    'g06',
    '8-K',
    '7.01,9.01',
    ['regulation_fd_disclosure'],
    'Item 7.01 Regulation FD Disclosure. The Company will present at an investor conference on November 4, 2026. The presentation slides are furnished as Exhibit 99.1 and shall not be deemed filed.'
  ),
  example(
    'g07',
    '8-K',
    '8.01',
    ['other_event'],
    'Item 8.01 Other Events. On May 1, 2026, the Board of Directors authorized a new share repurchase program of up to $90 billion of the Company common stock.'
  ),
  example(
    'g08',
    '8-K',
    '8.01,9.01',
    ['other_event'],
    'Item 8.01 Other Events. The Board of Directors declared a quarterly cash dividend of $0.26 per share, payable on November 13, 2026 to shareholders of record on November 10, 2026.'
  ),
  example(
    'g09',
    '8-K/A',
    '5.02',
    ['officer_director_change'],
    'This Amendment No. 1 amends the Current Report on Form 8-K filed on August 2, 2026 to report the compensatory arrangements of the newly appointed Chief Operating Officer under Item 5.02.',
    'amendment: same event type, flagged as an amendment'
  ),
  example(
    'g10',
    '8-K',
    '1.05',
    ['cybersecurity_incident'],
    'Item 1.05 Material Cybersecurity Incidents. On July 14, 2026, the Company detected unauthorized access to certain internal systems by a threat actor and activated its incident response plan.'
  ),
  example(
    'g11',
    '8-K',
    '2.01,9.01',
    ['acquisition_or_disposition'],
    'Item 2.01 Completion of Acquisition or Disposition of Assets. On August 15, 2026, the Company completed its previously announced acquisition of all outstanding shares of the target for $2.1 billion in cash.'
  ),
  example(
    'g12',
    '8-K',
    '2.05',
    ['exit_costs'],
    'Item 2.05 Costs Associated with Exit or Disposal Activities. The Company approved a restructuring plan including a reduction of approximately 6% of its workforce and expects to incur charges of $400 million to $500 million.'
  ),
  example(
    'g13',
    '8-K',
    '2.06',
    ['material_impairment'],
    'Item 2.06 Material Impairments. The Audit Committee concluded that a material charge for impairment of goodwill of the hardware reporting unit is required under generally accepted accounting principles.'
  ),
  example(
    'g14',
    '8-K',
    '3.01',
    ['delisting_notice'],
    'Item 3.01. On April 2, 2026, the Company received a letter from the Listing Qualifications Department of The Nasdaq Stock Market notifying it that it was not in compliance with the minimum bid price requirement.'
  ),
  example(
    'g15',
    '8-K',
    '4.01,9.01',
    ['auditor_change'],
    "Item 4.01 Changes in Registrant's Certifying Accountant. The Audit Committee dismissed its independent registered public accounting firm and engaged a new firm for the fiscal year ending December 31, 2026."
  ),
  example(
    'g16',
    '8-K',
    '4.02',
    ['non_reliance_restatement'],
    'Item 4.02. The Audit Committee concluded that the previously issued financial statements for fiscal year 2025 should no longer be relied upon because of an error in revenue recognition, and will be restated.'
  ),
  example(
    'g17',
    '8-K',
    '5.03',
    ['charter_or_fiscal_year_change'],
    'Item 5.03 Amendments to Articles of Incorporation or Bylaws. The Board of Directors approved amendments to the Bylaws to update the advance notice provisions, effective immediately.'
  ),
  example(
    'g18',
    '8-K',
    '5.02,5.03',
    ['officer_director_change', 'charter_or_fiscal_year_change'],
    'The Board increased its size from eleven to twelve members, amending the Bylaws accordingly (Item 5.03), and appointed a new independent director to fill the resulting vacancy (Item 5.02).'
  ),
  example(
    'g19',
    '8-K',
    '1.03',
    ['bankruptcy'],
    'Item 1.03 Bankruptcy or Receivership. On March 9, 2026, the Company and certain of its subsidiaries filed voluntary petitions for relief under Chapter 11 of the United States Bankruptcy Code.'
  ),
  example(
    'g20',
    '8-K',
    '2.04',
    ['obligation_triggered'],
    'Item 2.04. The failure to make the interest payment due on the senior notes constitutes an event of default under the indenture, and the trustee declared the principal immediately due and payable.'
  ),
  example(
    'g21',
    '8-K',
    '3.02',
    ['unregistered_equity_sale'],
    'Item 3.02 Unregistered Sales of Equity Securities. The Company issued 1,250,000 shares of common stock in a private placement exempt from registration under Section 4(a)(2) of the Securities Act.'
  ),
  example(
    'g22',
    '8-K',
    '3.03,5.03',
    ['security_holder_rights_modified', 'charter_or_fiscal_year_change'],
    'The Company filed a certificate of amendment to its certificate of incorporation (Item 5.03) effecting a reverse stock split that modifies the rights of holders of its common stock (Item 3.03).'
  ),
  example(
    'g23',
    '8-K',
    '5.01',
    ['change_in_control'],
    'Item 5.01 Changes in Control of Registrant. Upon completion of the merger, the Company became a wholly owned subsidiary of the acquirer, resulting in a change in control of the registrant.'
  ),
  example(
    'g24',
    '8-K',
    '5.05',
    ['code_of_ethics_change'],
    "Item 5.05 Amendments to the Registrant's Code of Ethics. The Board adopted an amended Code of Business Conduct applicable to all employees, including the principal executive officer."
  ),
  example(
    'g25',
    '8-K',
    '9.01',
    [],
    'Item 9.01 Financial Statements and Exhibits. The Company is filing the underwriting agreement as Exhibit 1.1 to be incorporated by reference into its registration statement.',
    'exhibits only: no event'
  ),
  example(
    'g26',
    '8-K',
    '2.02,7.01,9.01',
    ['results_of_operations', 'regulation_fd_disclosure'],
    'The Company announced its fourth quarter results (Item 2.02) and furnished the slides of its earnings call presentation under Regulation FD (Item 7.01).'
  ),
  example(
    'g27',
    '8-K',
    '12',
    ['results_of_operations'],
    'Item 12. Results of Operations and Financial Condition. On July 16, 2003, the Company issued a press release announcing its results for the third fiscal quarter.',
    'legacy item 12 (2003): replaced by 2.02'
  ),
  example(
    'g28',
    '8-K',
    '5,7',
    ['other_event'],
    'Item 5. Other Events. The Company announced a two-for-one stock split. Item 7. Financial Statements and Exhibits.',
    'legacy items 5 and 7 (pre-2004): 5 is other events, 7 is exhibits'
  ),
  example(
    'g29',
    '8-K',
    '4',
    ['auditor_change'],
    "Item 4. Changes in Registrant's Certifying Accountant. The Company dismissed its independent auditors effective March 31, 2002.",
    'legacy item 4: replaced by 4.01'
  ),
  example(
    'g30',
    '10-Q',
    '',
    [],
    'Quarterly report for the period ended June 30, 2026.',
    'not a current report'
  ),
  example(
    'g31',
    '8-K',
    '2.02, 9.01',
    ['results_of_operations'],
    'Item 2.02. The Company issued a press release reporting its results for the fiscal year ended September 27, 2026.',
    'spacing in the items field'
  ),
  example(
    'g32',
    '8-K',
    '5.02,5.02,9.01',
    ['officer_director_change'],
    'Item 5.02. The Chief Executive Officer will retire on December 31, 2026; the Board appointed his successor effective January 1, 2027.',
    'duplicated item code'
  ),
  example(
    'g33',
    '8-K',
    '',
    ['other_event'],
    'Item 8.01 Other Events. The Company announced that it will relocate its corporate headquarters to Austin, Texas.',
    'items metadata missing: the deterministic tier cannot see the event (known gap)'
  ),
  example(
    'g34',
    '8-K',
    '5.08',
    ['shareholder_nominations'],
    'Item 5.08 Shareholder Director Nominations. The annual meeting will be held on May 20, 2027; nominations under the proxy access bylaw must be received by January 30, 2027.'
  ),
  example(
    'g35',
    '8-K',
    '1.04',
    ['mine_safety'],
    'Item 1.04 Mine Safety. The Company received an imminent danger order under section 107(a) of the Federal Mine Safety and Health Act at one of its mines.'
  ),
  example(
    'g36',
    '8-K',
    '6.02',
    ['abs_event'],
    'Item 6.02 Change of Servicer or Trustee. Effective September 1, 2026, a successor servicer replaced the master servicer of the trust.'
  ),
  example(
    'g37',
    '8-K',
    '2.03,9.01',
    ['direct_financial_obligation'],
    'Item 2.03. On May 5, 2026, the Company issued $4.5 billion aggregate principal amount of senior unsecured notes due 2031 and 2036.'
  ),
  example(
    'g38',
    '8-K',
    '7.1',
    ['regulation_fd_disclosure'],
    'Item 7.01 Regulation FD Disclosure. The Company posted an updated investor fact sheet on its website.',
    'item code without zero padding'
  ),
  example(
    'g39',
    '6-K',
    '',
    [],
    'Report of foreign private issuer furnishing its interim results.',
    'foreign private issuer form: not an 8-K'
  ),
  example(
    'g40',
    '8-K',
    '10.01',
    [],
    'Report with an item code that Form 8-K does not define.',
    'unknown item code: reported, never guessed'
  ),
]
