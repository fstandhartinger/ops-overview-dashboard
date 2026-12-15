# ops-overview-dashboard

Private operations cockpit (code only — no data, no customer information lives in this repository).

- `server.py` — Python stdlib server: password login (signed HttpOnly session cookie, valid for a year and renewed daily while in use; `SameSite=Lax` so links from Telegram keep the session; rate-limited), bearer-token
  snapshot ingest (`POST /api/ingest`), authenticated `GET /api/data`, strict CSP (self only).
  `/healthz` answers `ok`, or `ok empty` when no snapshot is loaded yet (so the private collector re-pushes after a redeploy).
- `static/` — vanilla JS + SVG cockpit: status verdict, KPI strip, sections for money, traffic, capacity, models and operations.
  Light/dark themes, mobile-first, no external code.
- Data is produced by a private collector elsewhere that reads only read-only sources and pushes a JSON snapshot
  (schema `cockpit/2`) including its own history.

Env: `DASH_PASSWORD`, `DASH_SESSION_SALT`, `DASH_PUSH_TOKEN` (required), `DASH_DATA_DIR` (default `/data`, falls back to tmp).

Card ages describe successful source reads (cached producers retain their own read timestamps).
The private collector keeps model ownership in a single explicit config, diagnoses latency per
model/account, and sends filesystem paths and sizes for the server storage card. A quiet event
stream is fresh after a successful read; event times remain separate metadata.

The Serverlast card reads `sections.ops.data.load`: `hosts` contains Sandy and LeChonk
with `ok`, `server`, `host`, `as_of`, `age_s`, `load1`, `load5`, `threads`, `soft_load`,
`hard_load`, `verdict` (`ok`/`soft`/`hard`/`unavailable`) and `history` buckets
(`t` as UTC epoch seconds, `mean_load1`, `max_load1`). `window_end` anchors the 24-hour
chart. A missing host, failed read or snapshot older than twenty minutes (collector runs every 15 min) displays unavailable.
The chart preserves missing history buckets as gaps; dashed labelled lines show the
soft and hard limits. Source samples and fixture snapshots stay outside this repository.

Series and row collections are JSON arrays, including when a query failed.
Partial query failures are recorded in the section data's `source_errors` map,
keyed by field, with `ok: false`, `error` and an empty `as_of`. An unavailable
array stays empty. The UI also handles older snapshots where the failure
object occupied the array field. Run the regression test with
`node --test tests/failed-snapshot.cjs`.

The statistics cards read optional `stats` in the private snapshot. It contains
daily UTC aggregates for `billing` (account counts, net top-ups, billed usage,
models and attributed signup cohorts), `analytics` (daily visitors and funnel
event counts), `requests` (request tier) and `gpu` (occupied/available slot time).
Each source has its own coverage and freshness, and `stats.errors` reports
failed refreshes. The collector retains the daily aggregates on Sandy and can
re-serve the last authenticated snapshot after a redeploy. Test the frontend
with `node --test tests/*.cjs`.

Funnel statistics (snapshot fields are optional). Cross-site and arrival-to-sign-up estimates
compare aggregate counts by UTC day, model and source group. Session joins within Benchmark
Heaven and account joins after registration supply measured cohort rates. There is no separate browser
arrival event: an arrival is an existing decisionmodels.io page view whose address carries
the Use-button labels. `stats.analytics` may
carry `use_visitors` (`[day, sessions on pages that render a Use link, of which with a
Use click]`), `click_join` (`[day, click events, click events in a session with a
pageview]`), `click_arrival` (`[UTC day, model, Use clicks, Use-labelled arrivals]`, both
sides counted once per Umami session, model and day; the click day is the click's day
label when it lies within one day of the event, else the event day), `arrivals_est`
(`[day, model, distinct session+model pairs]`),
`entries` (`[day, source group, entry sessions]`) and the coverage starts
`use_visitors_since`, `click_session_since`, `click_day_since`, `use_arrival_since`
(first deduped Use-labelled arrival), `click_arrival_since` (coverage of deduplicated clicks and arrivals after clicks
join visitor sessions), `entries_since`. A `arrival_day_since` field of older snapshots is
ignored. `stats.attribution` carries
account cohorts per source group: `rows` (`[sign-up day, group, model, tier, accounts,
with first top-up, with first billed request after it]`), `touch_windows` (per dashboard
range key: `[group, model, from, to, accounts, with first top-up, billed]` summed by
first-touch day; model `''` is the group total; every account count 1-4 is the string
`"<5"`, a cell hidden to protect a single `"<5"` sibling is `"*"`), `since`,
`model_since`, `attribution_since`, `touch_day_available`, `touch_day_since`. Rates are
labelled as measured (matched sessions or accounts), aggregate estimates, or unconnected
ratios and always show numerator, denominator and period; a `"<5"` numerator is shown as
"<5 von N" without a percentage.

The optional `stats.consented_arrival` source renders the latest fixed UTC reporting
week for on-site sign-up measurement with consent. It takes `as_of`, `starts_on`,
`ends_before`, and `rows`. Each row relays `category`, `status`, `visits` and
`registrations` from the aggregate-only reporting query, retaining its suppression
markers. The collector supplies one fully covered week only after the expiry sweep
is confirmed through week end plus two hours. Keep this week outside the dashboard’s
model, region and rolling range filters. If the collector has no reporting source,
omit the section. Report read failures as `stats.errors.consented_arrival`.
