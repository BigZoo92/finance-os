# Electricity providers (Maison)

Research seen on 2026-12-07 from official sources only. Re-check before changing the adapter. Facts marked UNVERIFIED have no primary source.

## Conso API (chosen)

Sources: https://conso.boris.sh/ , https://conso.boris.sh/documentation/ , https://conso.boris.sh/migration-2026 (created 2026-10-06, last edited 2026-11-30), https://conso.boris.sh/blocage-ip , source code https://github.com/bokub/conso-api (`functions/api/[type].ts`, `lib/auth.ts`, latest commit ce0cf30e of 2026-12-04, old API cut in 5b9d8aac of 2026-11-30).

- Upstream: Enedis Data Connect **Mesure synchrone V2** (`https://gw.ext.prod.api.enedis.fr/mesure_synchrone_auto/v2`, listed at https://datahub-enedis.fr/services-api/data-connect/documentation/mesures-v1/). Conso API states V2 shipped on 28 September 2026 and that Enedis cut Metering Data V5 on 26 November 2026 (it now answers 404). Enedis publishes no date on its page: the go-live and cut-off dates are UNVERIFIED against Enedis itself. Do not use V5 examples (`daily_consumption`, `consumption_load_curve`, `meter_reading.interval_reading`): `daily_consumption` now returns 404.
- Request: `GET https://conso.boris.sh/api/<type>?pointId=<PRM>&dateDebut=YYYY-MM-DD&dateFin=YYYY-MM-DD`. Old parameter names `prm`, `start`, `end` are still accepted as aliases; the adapter uses the new ones. Types used: `consommation_quotidienne` (daily, Wh), `courbe_de_charge_consommation` (load curve, W average per interval). Also available, unused: `index_consommation`, `puissance_conso_max_quotidienne`, production types.
- Range: `dateDebut` inclusive, `dateFin` exclusive (Enedis guide: values "s'arrêteront la veille"). The server's date regex is unanchored, so the adapter validates days strictly itself.
- Auth: `Authorization: Bearer <token>`. The token is an HS256 JWT issued after the Enedis consent (`duration=P3Y`), valid 1094 days, `sub` lists the PRMs it covers. A PRM outside `sub` gets 401. The adapter reads `exp` (without verifying) only to tell an expired consent from a bad token. PRM: 14 characters (the server checks length only; the adapter requires 14 digits).
- Consent lifecycle: at most 3 years per Enedis guide (04/2025), one PRM per consent, history at most 36 months. Renewal means consenting again; revocation at mon-compte-particulier.enedis.fr (partage-donnees-tiers). A revoked consent surfaces as an Enedis 403 passed through.
- Response (V2 body passed through): `grandeur[]` with `grandeurMetier` (`CONS`), `unite` (`Wh` daily, `W` load curve), `points[{ v: string|null, d }]`. Daily `d` is `YYYY-MM-DD`; load-curve `d` is `YYYY-MM-DD HH:mm:ss` local Paris time without offset and marks the **end** of the interval (`p` = `PT30M`). Fields `n`, `iv`, `ec` are UNVERIFIED and ignored. Ordering is ascending in every example but not documented.
- Errors: Conso API `{ status, message }` (400 bad parameters or missing header, 401 bad token or PRM not covered, 404 retired type, 405 non-GET, 500 token refresh failure "Réessayez plus tard"); Enedis errors wrapped as `{ status, message: "The Enedis API returned an error", error: <Enedis body> }`, e.g. `ADAM-ERR0123` (period before the meter's activation), `no_data_found`, `900908` (403 forbidden). The IP block is a plain HTML 403. No 429 body or expired-consent code is documented (UNVERIFIED).
- Availability: day D is published on D+1 usually around 08:00, sometimes one or two hours later; missing at 10:00 means likely D+2.
- Quotas: shared by all users. The homepage states 5 requests/s and 10 000/h; the Enedis guide states 5/s per API and/or 1 000/h (conflicting). Abuse leads to an IP block within 12 hours, possibly for months. Expected use: one call per PRM per day, two or three with retries, at an irregular minute between 06:00 and 10:00, one retry in the early afternoon.
- Load curve: 7 days per call and 24 months of history according to MyElectricalData's OpenAPI (UNVERIFIED against Enedis). Requires the hourly collection to be enabled on the Enedis account, otherwise `no_data_found`.
- User-Agent: required for apps for the general public; the adapter always sends `HOME_CONSO_API_USER_AGENT`.

### How the adapter applies it

- Backfill: 730 days by default (max 1 095), chunks of 180 days newest first, 1.5 s pause between calls, stops at the first `MissingHistory`. About five calls once.
- Daily: one call at a stable irregular minute between 06:00 and 10:00 Paris re-reading a 14-day reconciliation window, one afternoon retry only when yesterday is still missing, plus one load-curve call (7 days) when enabled.
- Retries inside a call: only 502, 503, 504, network errors, timeouts and the transient 500; two attempts total. 429 and the IP block are never retried in the same run. Credential, consent and configuration errors stop the schedule until the owner acts (manual refresh is the only way to try again).
- Raw bodies are not stored: the normalized values plus `fetched_at` and revisions are enough to audit corrections, and the body contains the PRM.

## MyElectricalData (rejected as fallback)

Sources: https://www.myelectricaldata.fr/ (homepage and OpenAPI v1.5.15), `/ping` answered `{"status":true,...}` on 2026-12-07; https://github.com/MyElectricalData/myelectricaldata_new (v2.26.2 of 2026-12-07, `docs/external-apis/enedis-api/data-connect-2026/README.md`).

Decision: **rejected with evidence**, not implemented.

- Same upstream: it reads the same Enedis Data Connect `mesure_synchrone_auto/v2` (with a V5 fallback). An Enedis outage, a late publication or a consent problem hits both, so it adds no availability for the failures that matter.
- Second consent and second credential set for the same PRM, more secrets to hold.
- Tighter quota on the public gateway (50 calls/day without cache).
- Unstable public contract: the public pages still document V5-style routes and a v1 consent, the new code documents `/api/enedis/consumption/daily` with client credentials and an `X-MED-Format: 2026` header, and `/api/openapi.json` answered 404 on 2026-12-07.
- Its optional cache keeps consumption data on a third party.
- The only failure it would cover is Conso API itself being down or blocking our IP. Fail-soft covers that: the last stored data stays visible with a delayed state and the next scheduled run retries.

Revisit if Conso API stops operating or MyElectricalData publishes a stable, documented API.
