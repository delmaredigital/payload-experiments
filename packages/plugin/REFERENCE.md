# @delmaredigital/payload-experiments

> Interim full reference, kept until the docs site exists. For installing and using the plugin, start with the [README](README.md).

> ⚠️ Upgrading to 0.4? Run `payload migrate:create` for four nullable plugin columns (`xp_experiments.page_collection` and its `_xp_experiments_v` counterpart, `xp_phases.placement_docs`, `xp_state.retired_slugs`), plus the Experiment block and `xpGoal` columns if you adopt them, then `payload generate:importmap`. Saves on pages, blocks and Puck collections can now be refused while a test runs on them (`page-busy`, `interacting-tests`); Puck tests whose slot is only on a draft can't start until the page is published; host `metricSources` ids may not start with `click:`; `admin.editorUrl` now receives a required `editor` argument. See the CHANGELOG's BREAKING section.

> ⚠️ Upgrading to 0.3? For 0.3.0-rc.1, every `linkIdentity` call must supply `verified`; it now returns an outcome. Run `payload migrate:create` for the nullable `xp_identities.verified_at` column and `user_id` index, plus the release-pages columns listed in the CHANGELOG (`decision_pages_released_at` / `decision_pages_released_by` on `xp_experiments` and their `version_` counterparts on `_xp_experiments_v`). Existing identity links become unverified; see the CHANGELOG for optional backfill.

> ⚠️ Upgrading to 0.2? After upgrading, run `payload generate:importmap`: the Tests surface is registered through admin.dependencies, and without it the Tests routes show a 'not installed' message instead of the Tests screen. In 0.2.0-rc.2, the Tests server views moved from `/rsc` to `/admin/rsc`, so the import map must be regenerated when upgrading from rc.1 too. The old experiments edit-form components are gone from `/admin/client`, and the `xp-experiments` admin list and edit views now redirect to the Tests surface.

A/B testing for Payload CMS and Next.js, with results inside the admin and data
in your own Postgres database. Editors can test blocks, whole pages and
registered flag points, choose a winner, and make it the permanent content.
Results count people who actually saw the content, with checks for traffic
imbalances and metrics that must not get worse. Puck support is optional.

```sh
pnpm add @delmaredigital/payload-experiments
```

## Setup

Requires Node.js `>=22.23.4`, Next.js App Router, and Postgres through
`@payloadcms/db-postgres` with transactions enabled. Other database adapters
are not supported. Install the peers used by your host:

| Peer | Range |
| --- | --- |
| `payload`, `@payloadcms/db-postgres`, `@payloadcms/next`, `@payloadcms/ui` | `>=3.90.0 <4` |
| `next` | `>=16.4.1 <17` |
| `react`, `react-dom` | `>=19.2.1 <20` |
| `pg` | `>=8.13.0 <9` |
| `@puckeditor/core` (optional, for Puck integration) | `>=0.24.0` |

Create one proxy runtime, then a server runtime shared by your Payload config
and server readers. Keep Payload imports lazy so the proxy stays independent
of Payload, React and Puck:

```ts
// experiments/proxyRuntime.ts
import {
  defineExperimentsProxyRuntime,
  createPostgresManifestLoader,
} from '@delmaredigital/payload-experiments/runtime/proxy'
import { manifestPool } from '@/db/manifestPool' // host-owned pg Pool

export const proxyRuntime = defineExperimentsProxyRuntime({
  secret: process.env.XP_SECRET!,
  apiRoute: '/api', // match Payload's config.routes.api
  loadManifest: createPostgresManifestLoader({ pool: manifestPool }),
})

// experiments/serverRuntime.ts
import { defineExperimentsServerRuntime } from
  '@delmaredigital/payload-experiments/runtime/server'
import { proxyRuntime } from './proxyRuntime'

export const serverRuntime = defineExperimentsServerRuntime(proxyRuntime, {
  getPayload: async () => {
    const { getPayload } = await import('payload')
    const { default: config } = await import('@payload-config')
    return getPayload({ config })
  },
})

// In payload.config.ts
import { createExperimentsPlugin } from '@delmaredigital/payload-experiments'
import { serverRuntime } from '@/experiments/serverRuntime'
import { canManageExperiments } from '@/access/experiments' // host permission check

// Add to buildConfig({ plugins: [...] })
createExperimentsPlugin({
  runtime: serverRuntime,
  access: { manage: canManageExperiments },
  puck: {
    enabled: true,
    collections: ['pages', { slug: 'templates', field: 'content' }],
  },
})
```

`secret` is required on `defineExperimentsProxyRuntime`, not a top-level plugin
option. Use a stable, private secret shared by all instances. For rotation, pass
an array with the newest secret first; older entries verify existing signatures.
Set a finite `connectionTimeoutMillis` on the host's manifest pool to bound
connection acquisition. `createPostgresManifestLoader` also accepts `schemaName`
when Payload uses a custom Postgres schema. It reads the private compiled
manifest directly, avoiding HTTP calls back into your deployment.

`createExperimentsPlugin` requires `runtime` and `access.manage`. The permission
callback receives `{ req }` and must return a boolean (or a promise of one);
permission is granted only for `true`. Optional `access.admin` and
`access.readResults` default to `manage`; `access.readIdentities` defaults to
`admin`. Use `admin` for code experiments and changing the analysis method.
Other plugin options are `flagPoints`, `metricSources`, `eventSources`,
`attributeKeys`, `pages`, `puck` and `events`:

- `attributeKeys` declares targeting attributes as `{ type, values? }`, with
  `type` one of `string`, `number`, `boolean`; optional string `values` supplies
  an admin select. Pass only non-identifying attributes.
- `puck.collections` registers existing host collections for placement discovery,
  content-change markers and making winners permanent. A slug string uses the
  `puckData` JSON field; `{ slug, field }` names another field. `puck.enabled`
  defaults to `true` when this list is non-empty; set it explicitly in TypeScript
  config (the current public type requires it). `false` disables the installed
  content-change hook.
- `events.retentionDays` defaults to `180`; `events.maxBodyBytes` to `8192`.
  Both must be positive integers. Set `events.rateLimit` to a host adapter
  called with `{ req, unitId, unitType }`. Return `true` to permit the request.
  Combine a per-unit limit with a higher cap for the trusted client address.
  Pass `false` when an upstream control limits the route.
- `events.dimensions` (optional, default none) names up to 8 request attributes
  to record on each exposure for later analysis, for example `['loggedIn']`.
  Values come only from the attributes the server computes for that request
  (`path`, `loggedIn`, `staff` and your `getUnit` attributes), never from what a
  browser sends; only strings (first 64 characters), numbers and booleans are
  kept. Names that identify a person (such as `userId`, `email` or `ip`) are
  refused at startup, but whether an attribute you add yourself identifies
  someone is your responsibility. For client-reported exposures `path` is the
  page path from the request's `Referer`. Reporting by dimension is not yet
  available.
  Supply a shared limiter suitable for your deployment; there is no built-in
  in-memory limiter.

The plugin adds `xp-experiments`, `xp-phases`, `xp-layers`, `xp-metrics`,
`xp-events`, `xp-identities`, `xp-results-snapshots` and the `xp-state` global.
The host owns their migrations. After registering the plugin, generate and
review a migration, then apply it in the host:

```sh
pnpm exec payload migrate:create
pnpm exec payload migrate
```

## Next.js proxy

For a standalone proxy, export the wrapper from your host's `proxy.ts`:

```ts
import { createExperimentProxy } from '@delmaredigital/payload-experiments/proxy'
import { proxyRuntime } from '@/experiments/proxyRuntime'

export const proxy = createExperimentProxy(proxyRuntime)
```

To compose with other proxy logic, call `resolveExperiments` and forward its
request headers on **both** the normal response and any page rewrite. Then call
`applyExperiments` to attach response cookies and headers:

```ts
import { NextResponse, type NextRequest } from 'next/server'
import { resolveExperiments, applyExperiments } from
  '@delmaredigital/payload-experiments/proxy'
import { proxyRuntime } from '@/experiments/proxyRuntime'

export async function proxy(request: NextRequest) {
  const result = await resolveExperiments(request, proxyRuntime)
  const options = { request: { headers: result.requestHeaders } }
  const response = result.rewrite
    ? NextResponse.rewrite(result.rewrite, options)
    : NextResponse.next(options)
  return applyExperiments(response, result)
}
```

The default `xp_id` cookie is a signed opaque visitor id: HttpOnly,
SameSite=Lax, Secure on HTTPS, path `/`, lifetime 365 days. Runtime `cookie`
options are `name`, `maxAgeDays`, `legacyCutoff`, `domain` and `consent`.
The proxy mints a cookie on an eligible document navigation and forwards it
into that request so server readers see it immediately. The lifetime
from issue or last renewal is capped at 400 days. Lowering it can expire an
existing cookie. Pre-rc.9 cookies stop verifying on January 7, 2028 (UTC).
Set `cookie.legacyCutoff` to an earlier UTC date in `YYYY-MM-DD` format if needed.
Inbound `x-xp-*` headers are removed before any skip check. The proxy writes
signed `x-xp-assignments` (at most 1 KB) and `x-xp-request` (method, path/search
and consent, at most 2048 bytes). Server readers verify these; unsigned or
changed values are ignored, with a safe fallback when context is missing.

`cookie.consent(request)` must read **cookies and headers only**: server
conversion and identity helpers call it with a placeholder URL. When it returns
`false`, nobody is enrolled, including signed-in users; no visitor id is minted
or honoured, and an existing unit cookie is removed from the forwarded request.
Running tests show the Original. Decided winners without an active holdout
round still serve the decided content subject to targeting. Archived page
rewrites serve shipped content by path alone. Neither records exposure.
`linkIdentity` and `trackConversion`
also become no-ops when consent is declined. Omitting `consent` permits cookies
and enrolment.

Optional runtime `getUnit(request)` returns `{ userId?, attributes,
sessionUnknown? }`, synchronously or asynchronously. Use opaque user ids. With
no session token, return known logged-out attributes such as
`{ loggedIn: false, staff: false }`. With a verified session cache, return the
known user and attributes; with an unresolved session, set `sessionUnknown:
true`. User-unit experiments and session-dependent targeting can then be
resolved on the server through `getUser`. Server runtime options `userIdOf`
(default `String(user.id)`) and `attributesOf` map the host user to the unit id
and targeting attributes; server attributes take precedence. `attributesOf`
defaults to `{ loggedIn: Boolean(user) }`. If you declare `staff` in
`attributeKeys`, pass your own `attributesOf` that identifies staff to
`defineExperimentsServerRuntime`; the plugin refuses to start otherwise. The plugin owns the
normalized `path` attribute (no search, no trailing slash except `/`).

Staff, bots detected by the built-in user-agent list, preview renders and `HEAD`
requests produce no exposures. A signed `xp_preview` token can select a group
for review without counting it; preview responses are not cached. The plugin
skips admin, API, Next internals and asset paths. Host editor renders must also
remain outside exposure recording.

Whole-page experiments use visitor units only. Requests to any target path are
rewritten to the assigned group's page; a holdout sees the Original page. After
a winner is made permanent, losing paths keep rewriting to the winner while
the archived experiment record exists. A live experiment targeting a path takes
precedence. Decided winners remain subject to targeting.

## Server components (`/rsc`)

Import server helpers from `@delmaredigital/payload-experiments/rsc`.
`getAssignments(serverRuntime, { user? })` reads and verifies request context,
resolves deferred users, and recomputes stale or missing assignments using the
signed cookie and manifest. It is memoised per request. It reads dynamic Next
headers: call it inside `<Suspense>` under Cache Components, outside
`'use cache'`.

For Puck content, resolve before rendering and record only the returned
`rendered` list after the response. Capture all request values before `after()`:

```tsx
import { after } from 'next/server'
import { getAssignments, resolveExperimentData, recordExposures } from
  '@delmaredigital/payload-experiments/rsc'
import { serverRuntime } from '@/experiments/serverRuntime'

// Inside your async Server Component, after loading the host page:
const assignments = await getAssignments(serverRuntime)
const { data, rendered } = resolveExperimentData(page.puckData, assignments)
after(() => recordExposures(serverRuntime, rendered, assignments))
// Render `data` with your host's Puck render config.
```

**Exposure is the denominator.** Reading an assignment is not an exposure.
`resolveExperimentData` removes unselected content and returns only block
experiments actually present with the `render` policy. Pass that list to
`recordExposures(serverRuntime, rendered, assignments)`, never the full
assignment map. Only schedule it when you render that resolved content.
Viewport and pageview exposures come from the client; manual flag/code
exposures require an explicit host call. Non-enrolled units see the Original
without being counted. Same-unit exposures to multiple groups in a round are
excluded and reported.

Next's default prefetch does not render the dynamic subtree in `<Suspense>`.
Full prefetch (`<Link prefetch={true}>` or full `router.prefetch`) of pages with
`render`-policy slots is unsupported: it would record content before a visit.

`toClientAssignments(assignments, { pathname, apiRoute?, flagPoints?,
experiments? })` creates the provider value without visitor identifiers. Both
allow-lists default to empty. Use the served page's pathname for pageview
logging; see the client integration below.

`getFlagPoint(serverRuntime, id, { user? })` returns `arm`, `params`, `source`
(`experiment` or `default`), optional `experiment`/`experimentId`, and
`expose(renderedArm)`. Bind host code to the registered point id. It uses the
live experiment, then saved winner defaults, then the point's `defaultParams`.
Render the returned settings and call `await point.expose(point.arm)` only
when that arm's content is actually delivered; this records only the manual
exposure policy. Nothing is exposed by reading the point.

Other server integrations:

- `trackConversion(serverRuntime, { eventName, value?, idempotencyKey, userId?,
  headers? })` records a server event (default value `1`). Use a stable, globally
  unique idempotency key for each business event. Pass request headers when
  outside a Next request; a user-only server conversion can supply `userId`.
  Record revenue through trusted server code or a metric source, never a client
  beacon.
- `linkIdentity(serverRuntime, { headers, userId, verified })` belongs on every
  user-creation and proving sign-in path; see Identity linking below.
- `eraseUser(payload, { userId })` deletes the user's identities and associated
  events transactionally and returns `{ identities, events }` counts. Call it
  from the host's authorized user-erasure flow.
- `recordContentChange({ doc, previousDoc, req, collection })` can be called
  from a host collection's `afterChange` for content tagged with the arm-select
  field; for a collection with drafts, also add `captureContentBaseline` to its
  `beforeChange` hooks so the previously published content can be compared.
  Collections without drafts can also add `captureContentBaseline` for an exact
  raw comparison. Without it, the helper normalizes relationships to IDs. Supply
  the hook's transaction request. Puck collections get the hook automatically
  when enabled. Markers compare published content, and collections without drafts
  record on save. Drafts and autosaves skip recording. The helper logs audit
  failures without blocking the save. If the audit encounters unsupported
  isolation, it skips the marker and logs the reason once per transaction. A
  placement guard that encounters unsupported isolation refuses the save before
  the audit runs, raising a public `500` error with a plain message for editors.
- `experimentMetadata(serverRuntime, path)` returns metadata to merge into the
  page's Next metadata: live variant targets get noindex and an Original
  canonical; archived losing paths point canonically to the winner. It reads
  the signed request context via `headers()`, so it decides from the URL the
  visitor requested, not the rewritten route, and the Original's URL is never
  noindex. While a test is live the Original's URL also gets a canonical to
  itself, even when it is served with a variant's route: merge this result after
  your own metadata so its `alternates.canonical` wins over one derived from the
  rendered route. Call it only from a dynamic `generateMetadata`, never inside
  `'use cache'`; `path` is the fallback when the proxy did not run.
  `experimentSitemapFilter(path, manifest)` is a synchronous build-time filter:
  pass a privately server-loaded manifest and keep paths for which it returns
  `true`, excluding live variants and archived losing paths.

## Identity linking

Call `linkIdentity(serverRuntime, { headers, userId, verified })` on every
user-creation and proving sign-in path. It links the signed anonymous cookie
to an opaque user id on its own connection and never throws into sign-in.
`verified` is required. Pass `true` only when **this request proves, in this
browser, that the person owns the account**: a magic-link or one-time-code
callback, password sign-in, or OAuth callback. It does not mean "a session
exists" or "the account's email is verified". Registration alone uses `false`.

```ts
// Registration, before proof of account ownership:
await linkIdentity(serverRuntime, { headers, userId, verified: false })
// After successful magic-link/code verification in this browser:
await linkIdentity(serverRuntime, { headers, userId, verified: true })
// After a successful password sign-in (or OAuth callback):
await linkIdentity(serverRuntime, { headers, userId, verified: true })
```

An auth "after" hook that fires whenever a new session cookie is set also
fires on routine session refreshes; pass `verified: true` only from proving
sign-in paths, never from a refresh.

The result is `'linked'` for an inserted link, `'verified'` for an upgraded
unverified link, `'skipped'` for no consent, no valid unit cookie or an existing
link with nothing to change, and `'failed'` for an error (safely logged).
First link per browser wins; a different account never replaces it.

For visitor experiments with user-keyed events, verified links are always
eligible. Unverified links are eligible only before the first verification
across all of that user's browsers, or indefinitely if nobody ever verifies.
Each event goes to the earliest exposed eligible visitor. Eligible links
spanning groups are reported as a diagnostic. User-keyed CUPED covariates use
the same eligibility rule at each visitor's first exposure and credit one
aggregate value to the earliest eligible visitor per user.

Accepted limits:

- Cross-device: register in A, verify on B, keep using A. A's events after B's
  proof are not credited until a proving sign-in on A upgrades A. Events before
  B's proof, including the registration funnel, remain credited. Once A is
  upgraded, its link is verified and eligible for all its events, so the next
  results run also credits A's events from between B's proof and the upgrade.
- Password set before verification: a later password sign-in is proof the
  plugin accepts. Whether unverified registration may set a password is a host
  authentication concern.
- Shared device: a different user's verified sign-in never relinks an already
  linked browser and returns `'skipped'`; that user's events get no credit
  through that browser.
- If someone registers another person's email from their own browser and that
  person never signs in, a later user-keyed event the host records against that
  account (for example an offline gift) is credited to the registering browser.
  It needs a deliberate registration of someone else's email plus an event
  matched to that account, and it moves one unit's value, never assignment.
  There is no time window, so recurring gifts from never-signed-in donors keep
  counting.

## Results

The host owns scheduling and authentication. Call
`runResults(payload, { budgetMs })` in-process from your cron route; no Payload
jobs queue or HTTP call back into the application is needed:

```ts
// app/api/cron/xp-results/route.ts
import { runResults } from '@delmaredigital/payload-experiments/rsc'
import { serverRuntime } from '@/experiments/serverRuntime'
import { isAuthorizedCronRequest } from '@/auth/cron' // host-owned auth

export async function GET(request: Request) {
  if (!(await isAuthorizedCronRequest(request))) {
    return new Response('Unauthorized', { status: 401 })
  }
  const payload = await serverRuntime.getPayload()
  const result = await runResults(payload, { budgetMs: 20_000 })
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
}
```

The default budget is 20 seconds. Choose a budget below the host route's timeout.
The runner prioritizes the oldest snapshots, checks the remaining budget before
metrics, bounds waiting for host `query`/`covariate` promises and database
connections, and applies a remaining-budget SQL statement timeout. Hung work
cannot keep the runner waiting beyond that budget. Source failures mark that
metric unavailable. A timed-out source is reported in `unavailableMetrics`;
that experiment's new snapshots are not written, its previous snapshots remain,
and `budgetExhausted` signals the cutoff. Racing a host promise does not cancel
its underlying work: give your own source clients appropriate timeouts too.
The returned summary also includes `ran`, `skipped`, `swept`, `sweepAttempted` and `processedIds`.
Optional `experimentId` limits analysis to one experiment; `sweep: false`
disables retention for that call.

Analysis uses each round's frozen config and actual exposures. Its window ends
at `endedAt`; later exposures and conversions are excluded. Finished rounds
have a **24-hour late-beacon grace** before their final snapshot freezes: once
a snapshot has been computed after that grace, later runs leave it unchanged.
This does not extend the attribution window beyond the round's end.

Event retention defaults to **180 days after the experiment's final round
ends**, configurable with `events.retentionDays`. No experiment events are
swept while any of its rounds is open, including a long-lived holdout round.
The runner reserves part of its budget for the batched retention sweep.

Routes below are relative to Payload's `config.routes.api` (normally `/api`):

| Endpoint | Permission and response |
| --- | --- |
| `GET /xp/experiments/:id/results?phase=1&series=1` | `access.readResults`; round summaries, newest selected-round `snapshot` (`null` before a run), optional `decisionSnapshot` and requested time series. Without `phase`, a decided experiment opens on its decision round. |
| `GET /xp/editor-surface` | Logged-in manager or results reader; serialized admin surface configuration for the requesting user, with `Cache-Control: private, no-store`. No host wiring. |
| `GET /xp/experiments/summary?ids=...` | `access.readResults`; map of experiment ids to exposures, days and verdict summary. Encode each id individually, comma-join, and request at most 100 ids. |
| `POST /xp/experiments/:id/recompute` | `access.manage`; runs results for one experiment without sweeping and returns `{ snapshotId }`. Failed or budget-exhausted work returns an error. Frozen rounds stay frozen. |

## Flag points and metric sources

Register stable host integration points in `flagPoints`. `defineFlagPoint` and
`defineMetricSource` are optional typed identity helpers from the root export;
the root also exports the `FlagPoint`, `ParamField` and `MetricSource` types.

A `FlagPoint` has `id`, `label`, `params` and `defaultParams`. `params` maps
setting names to `ParamField` definitions: `{ type, label, required?, options?,
min?, max? }`. Supported types are `text`, `textarea`, `number`, `checkbox`,
`select`; select options are `{ label, value }`. Keep defaults valid for that
schema. Optional callbacks integrate host-owned content:

- `placements({ experimentId, arms, req })` returns
  `[{ arm, ok, detail? }]` for the required content groups at Start. Holdouts
  use Original content and are not passed as required placements.
- `makeContent({ experimentId, winner: { arm, params }, req })` runs when the
  chosen settings are made permanent. Match host tags on both experiment id
  and arm. Use the manager's `req` and `overrideAccess: false` for host-document
  writes. The plugin saves the winning settings as defaults for the point.

A `MetricSource`, registered in `metricSources`, has `id`, `label`,
`kind: 'binomial' | 'count' | 'revenue'`, and `keyedBy: 'visitor' | 'user'`.
Source ids starting with `click:` are reserved for click goals and refused at boot.
`clientWritable` optionally permits client conversions (revenue is always
server-only). `query({ from, to, unitIds? })` returns a promise of
`[{ unitId, value, ts }]`, **one row per event**, with `ts` a `Date`; use the
same opaque ids as assignment or identity linking. A user experiment requires
a user-keyed source. Visitor experiments can use a user-keyed source through
linked identities.

Optional `covariate({ units: [{ unitId, firstExposureTs }], lookbackDays })`
returns `[{ unitId, value }]`, one aggregate value per unit for pre-exposure
CUPED adjustment (the plugin asks for a 14-day lookback). Percentile
revenue capping reuses `query` over the 90 days before Start; the resolved cap
is frozen for the round. Capping affects decision statistics, while results
also show uncapped totals. Count and binomial metrics are never capped.

For simple yes/no outcomes, list names in `eventSources`, for example
`eventSources: ['signup']`. A bare string allows client writes; the object form
sets that permission explicitly:

```ts
eventSources: ['signup', { name: 'donation_completed', clientWritable: false }]
```

Names must match `/^[a-z0-9_]+$/` and be unique across both forms. Editors can
choose `events:signup` or `events:donation_completed` as binomial sources backed
by stored conversions with the corresponding `eventName`. Writable sources
accept both `trackConversion` and `trackConversionBeacon`; server-only sources
are recorded with `trackConversion`. Beacon conversions for a non-writable name
are dropped silently. Only listed names become `events:<name>` sources. They
support visitor and user units and do not represent counts or revenue in v1.

### Testing page SEO in the host

`pageKindSeoContract({ secret, original, versions, state, winner? })` from `/rsc`
returns `{ manifest, rows }`. States are `running`, `decided` and `archived`;
provide a winner path for the latter two. Build the host's test runtime with
`loadManifest: async () => manifest` and the same secret. For each row, set
`next/headers` to its signed `headers`, render metadata for `servedPath`, and
assert `expect.robots`, `expect.canonical` and `expect.inSitemap` against the
host's metadata and sitemap functions. This includes the Original served as
each version, including the homepage.

A host-level test mocks four boundaries: `next/headers`, the page loader,
the runtime and the site URL. Set `metadataBase` so relative canonical paths
resolve to your site URL.

### Whole-page options

| Option | Purpose |
| --- | --- |
| `pages.collections` | Optional array of `{ slug, pathOf, findByPath }`. `pathOf(doc)` derives a public path from the slug (used to protect live test paths); `findByPath(path, req)` resolves a published page to `{ id, published: true }`, or returns `null`. Start and readiness check every non-holdout version, including the Original. Registered collections must exist when this plugin runs. Localized publication status and field-level `beforeChange` hooks that rewrite paths after the collection guard are unsupported; derive paths from fields finalized before collection hooks. Without this option, readiness warns that pages are unchecked and Start keeps its existing behaviour. |

The page guard refuses a publish or publishing version restore that drops a
running block test's last **published** placement:
`“<test name>” is running and this is the only published place it appears. Stop the test, or keep its block on this page.`
Unpublish, trash and delete of its only published placement are also refused:
`“<test name>” is running and this page is the only published place it appears. Stop the test first.`
This applies to both block editors, REST and Local API writes, regardless of test
access. Another published placement in any registered block or Puck collection
permits removal; unpublished drafts do not count. Draft saves, autosaves and
draft-only restores are untouched: the guard performs no reads, scans or
experiment locks on those operations. The removal rule adds no queries or locks
to a publish that keeps its bindings or has no test blocks. Only removed bindings
are filtered from the existing test discovery read, with no extra query on saves
or deletes in page registrations. Only deletes outside a page registration use an
indexed slug lookup (and indexed under-lock status recheck). Only running tests
trigger a published-placement search, stopping at the first hit. Collections
registered under both editors are searched once, reading all languages together with `locale: 'all'` when localization is enabled. Existing page-path, live-publish
transaction and content-audit guards remain in force, including the refusal to
publish a running or decided block without a transaction even when keeping it.
Draft, stopped, decided and archived block tests do not trigger a placement search.
With transactions, removed draft/stopped bindings share the experiment lock with
Start and recheck status. Without transactions the plugin cannot serialize a
removal with a concurrent Start: draft/stopped removals retain their previous
behaviour; removal of a running test's last published placement fails with
`Save this page with transactions on.` Another published placement permits the
removal, subject to all earlier guards.

Removal protects against a running test having nowhere published to appear: a
published copy in **any language of any document** permits the write. Start is
different: it requires a placement in the starting request's language (with the
configured fallback). Removing only the French copy is allowed if an English copy
remains, even on the same document; removing the last copy in every language is
refused. Localized registered block/Puck fields are flattened from adapter locale
maps for comparison; collections without localized registered content behave the
same with localization on or off. The published search reads all locale data in
one pass per collection and stops at the first retained copy. Collections registered for experiments are refused at init only when localization, `experimental.localizeStatus` and `versions.drafts.localizeStatus` are all enabled: placement checks and page-test unpublish/restore guards require a shared publication status. Start supports
localized content placements; only **Make it the content** is unsupported on localized
collections (see the support table).

Claims use canonical language/fallback views. They are made after existing
path/interaction refusals pass; a failure in the scan or removal rule releases
that write's claim. Successful removals retain claims until the transaction ends
or a later published write restores the claimed content after its absence was
observed in `afterChange`. Overlapping writes retain claims conservatively.

For a bulk update or delete, a request-scoped adapter wrapper observes Payload's
actual access-filtered, limited selection before any document hooks run, adding
no query or global adapter mutation. An async operation context keeps
that selection and the draft/restore policy stable while another page awaits a
nested save, including restores that retain Payload's original request. Every document's check treats all selected
documents that would remove the test as removed, using the published content seen
under the experiment lock. If the change removes every published copy, every
removing document is refused, independent of evaluation order:
`“<test name>” is running and the pages in this change are the only published places it appears. Stop the test first.`
If a published copy remains outside the change, all removing documents pass this
rule. If a page fails for another reason, the bulk result conservatively says:
`“<test name>” is running and the pages in this change are the only published places it appears. Stop the test first, or change these pages one at a time.`
There is no retry promise: changing pages one at a time permits removing a copy
while another remains, and refuses the final removal. `afterOperation` releases
failed documents' claims and ends the bulk selection scope; successful claims
remain until transaction completion or an observed restoration. Payload's Local
API bulk catches do not call `afterError`, which also lacks a document identity,
so cleanup uses the bulk result. By-id failures end only their own operation frame when Payload rolls back the operation request; later writes match their own operation identity. With `db.bulkOperationsSingleTransaction`, every transaction deletion detaches the bulk frame from shared tracking and invalidates its async-scope fallback, including an operation-level failure that never reaches `afterOperation`. The exact operation request retains its selection and policy across per-document rollback and commit; `afterOperation` completes that token and preserves conservative result guidance. Cached-request restore failures redirect cleanup only when ordered execution scope identifies that restore; a stale unscoped restore can never consume its caller’s cleanup.
Lock keys are not ordered across documents within a bulk operation; concurrent
bulk operations can deadlock, which Postgres detects as `40P01` and the existing
busy refusal handles safely.

The plugin puts its operation entry hook first again at init; if another plugin later puts a hook ahead of it, ordinary draft saves, autosaves and publishes retain their own request policy, while bulk-selection prediction degrades to conservative per-page claims. A version restore caches its original request, so its draft flag cannot be recovered reliably with broken entry order: it is checked as a main-row write and a draft restore can be refused. A restore using a parent's request cannot borrow that parent's draft policy. Payload’s persistent `isRestoringVersion` context marker disables the draft exemption under broken entry order even when a preceding hook replaces the restore request. Under broken hook order the restore marker stays on the request, so later draft saves on that same request are checked as main-row writes and refused if they would remove the last running placement (refuse-only). Successful restore completion uses its returned request token and never finishes the parent as a fallback.

Host hooks must let nested Local API errors propagate: cleanup on an ordinary nested operation's own guarded request preserves the parent's frame, but Payload still rolls back the shared transaction and deletes its ID. For a broken-order restore failure, Payload's catch calls `killTransaction(req)` on the cached request, completing the parent's frame and leaving the restore frame on the stack; that stack is not read for guard decisions, so the effect is refuse-only.

Bulk predictions use incoming data, so host hooks that rewrite content before the removal guard can make refusals depend on page order; removal claims still protect the last published copy.

For a collection with drafts enabled, use a published-only slug lookup with the
manager's request and `overrideAccess: false`:

```ts
pages: {
  collections: [{
    slug: 'pages',
    pathOf: doc => typeof doc.slug === 'string' ? `/${doc.slug}` : null,
    findByPath: async (path, req) => {
      const { docs } = await req.payload.find({
        collection: 'pages', req, overrideAccess: false, draft: false, depth: 0, limit: 1,
        where: { and: [
          { slug: { equals: path.slice(1) } },
          { _status: { equals: 'published' } },
        ] },
      })
      return docs[0] ? { id: docs[0].id, published: true } : null
    },
  }],
},
```

Adapt both callbacks for the site's homepage path. These checks run before Start;
they do not protect pages from later deletion, unpublishing or renaming. Keep an
archived winner published at the same address: archived test URLs still point to it.
Whole-page registrations also install the sidebar test status and content-change hooks.
For 0.4.0, run `payload migrate:create` for `xp_state.retired_slugs`,
`xp_experiments.page_collection` and its version column, then
`payload generate:importmap`.

`contentOf(doc)` optionally selects the content your site renders (for example,
`doc.layout`). Published copies are compared with nested `id` and `blockName`
keys removed. Without it, content checks and page content-change comparisons
are skipped. `copyHint` (up to 200 characters), `copyUrl` (a root-relative path)
and `copyLabel` (up to 40 characters, requires `copyUrl`) customize the guidance
for making version pages. The default copy link opens the registered collection's
list under the configured admin route.

### `admin` options

Host links and kind descriptions are optional. For a host using payload-puck's
editor route, public pages and a `puck-templates` collection:

| Option | Signature and behavior |
| --- | --- |
| `admin.previewUrl` | `(placement: PreviewPlacement) => string \| null \| undefined \| Promise<string \| null \| undefined>`. Receives `collection`, `id`, `title`, `published`, and optional `slug`. May be async; return `null` to hide preview for that placement. Each call has a 2 s limit, with at most 8 lookups awaited concurrently. |

For example, pass:

```ts
admin: {
  editorUrl: ({ collection, id, draft, editor, doc }) =>
    `/admin/puck-editor/${encodeURIComponent(collection)}/${encodeURIComponent(String(id))}`,
  previewUrl: async ({ collection, slug }) => {
    if (collection !== 'pages' || slug === undefined) return null
    // Match the site's public page routing, including its homepage convention.
    return slug === 'home' ? '/' : `/${slug}`
  },
  descriptions: {
    block: 'Try different content on a landing page.',
    document: 'Try different versions of a donation ask.',
    setting: 'Try a different signup or donation prompt.',
  },
}
```

`PreviewPlacement` is exported from the package root and `/rsc`. Its `slug` is
the published main row's string slug, including for a placement found in a newer
draft with a different slug. It is absent for unpublished documents. `published`
describes the placement's version; the callback receives no other document fields.
An async callback can also look up the public path by `collection` and `id` using
the host's own data access. The old `({ collection, id }) => string` form still works.

Preflight resolves the URL callbacks on the server for block placements and sends
only URL strings to the client. A null/undefined result, a non-string, an exception,
a rejected promise or a timeout leaves preview hidden for that placement. When an
editor URL exists, the admin offers "Edit on page"; when neither URL exists, it
omits the row. Timed-out host work cannot be cancelled and keeps its concurrency
slot until it settles; if all 8 slots remain occupied, further preview lookups
are skipped for that preflight. Kind descriptions are available to the server views through
`config.custom.xp`.

A flag point can also declare `description?: string` to explain the setting below its label.

## Security

The unit cookie, assignments header, request-context header and preview tokens
are HMAC-SHA256 signed with purpose-separated inputs and constant-time
verification. Signing prevents a browser from choosing a trusted identity,
assigned arm, request context or preview group by editing a value. The manifest
is private. Store no PII beyond opaque unit ids: keep names, emails and other
identifying values out of attributes, params and event data.

Placement refusals deliberately name the running test even when the page editor
cannot read tests, so they can tell a colleague which test to stop.

Every collection/global access operation is explicit: create, read, update,
delete, readVersions and unlock. Managers operate experiments, layers and
metrics; results and identity reads have separate permissions. Internal event,
identity, round, snapshot and state writes are denied through ordinary
collection/global access. Every Payload Local API call declares
`overrideAccess`; request handlers and views pass `req` and
`overrideAccess: false`. The enumerated privileged operations are the events
insert and assignment lookup, `recordExposures`, server `trackConversion`,
`linkIdentity`, manifest reads, transition writes to plugin collections/state,
content-change markers, results writes and retention sweep, and `eraseUser`.
Host content writes when making a winner permanent still use the manager's
access. Privileged side effects follow their authorized operation in the same
transaction; identity linking deliberately uses its own insert-ignore connection
so duplicate links cannot abort sign-in.

`POST /xp/events` requires a valid signed visitor cookie or a server-verified
session. A session alone can report events for user tests. The route reads a
streamed body with an **8192-byte default limit** and accepts at most **20 events** per body.
It parses JSON regardless of content type for beacon compatibility. Exposure
beacons must name the current round, policy and the arm actually rendered;
the server recomputes assignment and drops mismatches while counting them
separately. Only manual, viewport and pageview exposure policies are accepted.
Conversions require a client-writable source, never revenue; client values are
stored as `1`, attributes are allow-listed, and the host's `events.rateLimit`
adapter must allow the request when enabled. Accepted and dropped events both return `202 {}`;
malformed requests can return errors. `click:<key>` conversions are also accepted
for defined click-goal keys matching `[a-z0-9][a-z0-9_-]{0,63}`; undefined or
invalid keys are dropped with `202`. Clicks carry no attributes, and defined
keys may be cached for up to 30 seconds.

**The real bound on slow or method-override bodies is the host firewall/platform
timeout.** A stream under the byte limit can remain open, and Payload can read
an `X-HTTP-Method-Override` body before the plugin's streamed cap runs. Apply
host firewall rules and platform request timeouts at that boundary.

Static checks enforce explicit access and keep raw SQL in the database modules,
but have accepted gaps: extracting a Payload method with a computed property
in destructuring; reflection through `Object.getOwnPropertyNames`,
`Object.getOwnPropertyDescriptor` or `Reflect.ownKeys`; capturing a computed
method from an unknown receiver and calling it later; `payload.jobs.*` calls
(the jobs queue is not used or supported here); lowercase SQL through `pg`;
and aliases changed through `let` reassignment. **Code review is the backstop**
for these patterns.

## Admin and client

**Tests** is a regular navigation group for managers only, with **All tests**
and **Goals**. It is the first named group, after Payload's default
Collections/Globals groups when the host has ungrouped entities. Payload's own
dashboard shows the Tests cards. A host collection with `group: 'Tests'` joins
the plugin's group.

After upgrading, run `payload generate:importmap` to register the two list views
and the Goals edit redirect. Without regeneration, both list URLs and the Goal
create/edit URLs show Payload's raw views.

### Client assignments and exposure

Read assignments on the server and pass them to `ExperimentsProvider` from
`@delmaredigital/payload-experiments/client`. Build its `value` with
`toClientAssignments` from `@delmaredigital/payload-experiments/rsc`:

```tsx
<ExperimentsProvider value={toClientAssignments(assignments, {
  pathname,
  flagPoints: ['signup-form'],
  experiments: ['welcome-copy'],
})}>
  {children}
</ExperimentsProvider>
```

`flagPoints` and `experiments` are allow-lists: both default to none. Include
only the flag points and experiments that the client needs. The provider value
contains no visitor identifier. Use **one `apiRoute` for every provider on a
page**, including nested providers; it is the API base, such as `/api`. When the
API isn't at `/api`, set that shared route through
`toClientAssignments(assignments, { pathname, apiRoute })`.

`useFlagPoint(id)` reads the current group and settings at a registered flag
point. `useExperiment(slug)` reads an allow-listed experiment. An unlisted flag
point or experiment slug throws in development and returns the Original with
one console error in production. Neither hook records exposure automatically.
For manual exposure, call
`expose(renderedArm)` only when that group's content actually showed, passing
the group key you rendered. Reading an assignment alone does not count as
seeing content. `expose()` sends only for experiments using the manual exposure
policy.

On each whole-page experiment target, render a nested `ExperimentsProvider`
whose value is built for **that page's pathname**, and put
`<ExperimentPageview />` inside it. This component reads from the nearest
provider and records the page that appeared, including after navigation.

Every page that renders Puck viewport slots also needs a provider. A
layout-level provider with empty allow-lists is enough:
`toClientAssignments(assignments, { pathname })`. Without a provider, viewport
exposures cannot be sent.

For a client-writable conversion, call
`trackConversionBeacon(eventName, { idempotencyKey })`. Pass a stable key for
conversions that matter, so retries count as the same conversion. It sends
nothing without a mounted provider. The server accepts only conversion sources
configured to allow client writes; record revenue on the server.

### Puck render and editor configs

Works with: payload-puck ≥0.10.3 (experiments ≥0.4.0).

With payload-puck 0.12.0's block visibility controls, a fully hidden Experiment
block, or one inside any fully hidden block, is not a place the test appears.
It is omitted from placement discovery and where-used, and cannot satisfy Start's
published-place requirement. Publishing a change that hides the last published
place of a running test is refused: `“<test name>” is running and this is the only published place it appears. Stop the test first, or keep its block visible on this page.` Draft saves follow the
same rules as removing a block.

The stored contract is `props._visibility = { hidden?: true, hideOn?:
('phone' | 'tablet' | 'desktop')[] }`. `hidden: true` or all three sizes means
fully hidden. Missing or malformed visibility is shown. The editor explains:
“This block is hidden, so visitors won't see this test here.” The public
`resolveExperimentData` path removes fully hidden blocks and their subtrees,
including legacy zones, before recording exposures. The Experiment render
component also returns nothing for its own fully hidden flag without a host wrapper.

Hiding on one or two sizes still leaves the block in the HTML and counts as a
place. Visitors on those sizes are still counted in the test, even when CSS hides
the block from view. The editor says, for example: “This block is hidden on phone.
Visitors on phone are still counted in this test.” Payload blocks editor
placements are unaffected. Make permanent leaves fully hidden siblings intact
and carries size-specific hiding onto the unwrapped winning blocks.
After Make permanent finishes, un-hiding a retained block lets you save and publish it again; visitors see the saved winner without a new exposure, and the editor shows the test’s current decided or archived state.

For payload-puck hosts, add one integration object on each side. In the render
config, pass `integrations` to `extendConfig`:

```ts
import { extendConfig } from '@delmaredigital/payload-puck/config'
import { experimentsPuck } from '@delmaredigital/payload-experiments/puck'
import { baseConfig } from './baseConfig'

export const renderConfig = extendConfig({
  base: baseConfig,
  integrations: [experimentsPuck()],
})
```

Call `experimentsPuckEditor()` once at module scope in a `'use client'` module,
then pass that array to `PuckConfigProvider`. A new object per render rebuilds
Puck's config and plugin list.

```tsx
'use client'

import { PuckConfigProvider } from '@delmaredigital/payload-puck/client'
import { experimentsPuckEditor } from '@delmaredigital/payload-experiments/puck/editor'
import { editorConfig } from './editorConfig'

const integrations = [experimentsPuckEditor()]

export function PuckProvider({ children }: { children: React.ReactNode }) {
  return <PuckConfigProvider config={editorConfig} integrations={integrations}>
      {children}
  </PuckConfigProvider>
}
```

The block chrome explains when you need to save the page to place its test, or publish it before starting. Configure refreshes saved placements when opened; the chrome and an open drawer refresh on window focus. Saving is never automatic. The admin keeps its page-placement instructions.

The Test sidebar field offers **Configure test**. The block header shows only the test name, status, notices and plain version tabs. It
opens a full-height right drawer with the same goal, guardrails, secondary goals,
audience, split, length, readiness, actions and results as the admin test surface.
Version content is edited on the canvas. The panel edits the test immediately;
it does not save or publish the page. A Start refusal uses the server's sentence.
Escape, Close and the backdrop dismiss the drawer and return focus to its button.
Links that leave the surface open in a new tab.

An unbound Experiment block is a setup state: **This Experiment block has no test yet.** Choose **Set up test** to create and bind a draft and immediately open Configure test. Creation uses `<page title> test` (or `Page test`), adding a number if that name is taken. It keeps Original and each populated variant, split evenly. Loading a page or inserting the block never creates a test. The sidebar also offers **Use an existing test**. Access refusals and creation failures keep their existing guidance and content intact.

Selecting an Experiment block opens **Test**, **Versions** and collapsed **More** groups in the sidebar. Test shows the saved name, status chip, notices, “Before you can start:” list, primary **Configure test**, and ready **Start** (draft), **Start a new round** (stopped) or **Stop** (running). Restart retains its confirmation; Decide stays in the drawer.

Versions show their saved names in tabs, sidebar headings, traffic fields, notices and content guidance. The first version defaults to **Original**; existing names such as **Control** are preserved. Each version has its own group with an always-visible **Name** input and **Traffic (%)**. Names save on blur or Enter, Escape restores the saved name, and **Saved** or the refusal appears beside the input. Version group headers select the corresponding block tab; tab selection marks the matching group. Original has no copy or removal actions. Variants offer **Copy Original here**, using the first version's saved name if renamed. Managers in draft/stopped tests can **Remove version** for any version except Original, with the existing content-count and shared-test confirmation. Locked inputs remain read-only with one explanation. **Add variant** and **Split evenly** follow the groups. Leftover versions have their own marked group, with **Add to the test** (draft managers) and confirmed **Delete its content**.

**More** contains **Use a different test**, opening the test picker or **Create a test** flow. The picker cannot clear a binding. To stop testing, Stop the test or delete the Experiment block. The server's placement rules still apply. Version inputs stay focusable while saving; a Name commit waits for a running version write and then applies to fresh test data. All controls share the block's document, write state, permissions and placements cache. No host wiring is required.

Draft and stopped tests show **Save this page to put the test on it.** or **Publish this page to start the test.** Running tests instead say **This test is running, but visitors won't see it here until this page is published.** (or **saved and published** for an unsaved placement). Decided and archived tests show no placement notice. While a notice is visible in a block, sidebar or open configure drawer, placements refresh about every four seconds while the editor document is visible. One timer serves the editor and deduplicates requests for the same test through the placements cache. It stops when no notice remains, when the tab is hidden, or when the notice unmounts. Other editor states do not poll. Refreshes retain the last settled placement display while pending and share one in-flight read per test. A failed read shows its failure guidance. Background refreshes keep settled readiness and Start mounted. Running placement notices use warning styling; draft and stopped placement blockers use danger styling. Focus refreshes are limited to once per ten seconds. Server placement checks still protect the last running placement when page content is saved.


Draft and stopped test setup sections use a red exclamation mark and border for blockers, a green check for completed steps, and neutral marks while unchecked. “Before you can start:” lists up to three blockers with section links and a count of any others. Links scroll to and focus the affected section. Outside click goals appear separately as named warnings and do not disable Start.

Creating a test from a block carries its existing versions and populated content into the new test with an even split. Binding an existing test keeps leftover content visible in tabs marked “not in this test.” Managers can add it to a draft test; any page editor can delete its page content after confirming the version name and block count. Running, stopped, decided and archived tests offer deletion only. Each leftover version has its own sidebar group. Save the page to keep content removal.

The Outline shows the version open on the block in every state: bound, unbound, and leftover content marked “not in this test.” Binding does not change this rule. Each populated version keeps its tab. Hidden version rows and their drop targets have no pointer hit area. Tabs stay fixed during a drag; hiding changes after it finishes. Tab state belongs to the editor session and is not saved in page content. Puck 0.24.0 preserves slot-field order through its zone index and renders direct sibling version wrappers; the plugin uses their position, guarded by the exact row count, static version labels and expected row markup. A mismatch reveals every version. A real-Puck contract probe protects this ordering and structure. If no block tabs are mounted, the previous empty-unused-slot filtering remains; an unknown test reveals all rows. Collapsible version groups and stronger group-row styling belong to payload-puck's Outline renderer.


The public `outline` override wraps the whole tree and provides no plugin-owned area inside a component row. A per-row “Showing Variant A. Switch versions on the block.” line is therefore omitted. No Puck-owned DOM is changed; the plugin reads row structure and updates only its own scoped stylesheet. payload-puck 0.10.3 uses this same Puck version.

Disabled editor actions explain the next step nearby: add Original content before copying, enter a test name before creating, wait for a test read or write, and leave the optional audience section alone when no choices are configured. A failed test read offers Retry. Validation errors mark their section in red, including Advanced. A failed placement read keeps its failure message instead of asking you to save. A readiness failure or unsaved test settings has an explicit reason above Start. Whole-page tests use page-specific outside-goal warnings.

Permission-dependent actions stay hidden until access is known; the sidebar Test
field shows a quiet loading line while its list read is pending. An unbound block
without test access says "You don't have access to tests." A bound test returning
404 says "The test for this block was deleted." and keeps the page-owned version tabs.
Managers can choose Set up test to replace the deleted binding with a draft built from this block's content.
Use a different test also offers Create a test for deleted or forbidden bindings, using the block's own versions without reading the unavailable test. Temporary failures offer Retry.

Page editors without manage or results access see "You don't have access to this
test. You can still edit its content." Populated versions remain available from
the page's own slot data with default version labels; their content stays editable
on the canvas. The sidebar Test field becomes a read-only sentence. Configure and
new-test actions are hidden. A missing bound test always shows the deleted-test sentence and no Configure, including
for results readers. An unbound results-only reader sees "You don't have access to
set up tests." A failed controls read shows "Test controls couldn't load." with
Retry; retry rechecks permissions before showing controls. Results-only readers see "You can view this test's
results." and can open Configure to read results,
without management controls or new-test actions. Both can remove the binding after
confirmation; all version content is retained. A refused (401/403) or missing (404)
status read permits confirmation, and the page guard checks placements on save.
A successful running-status read still requires readable placements and another
place to run; network and server failures show the retry sentence.


The drawer loads `GET <config.routes.api>/xp/editor-surface` when it opens;
no host provider or server wiring is needed. The endpoint requires a logged-in
user with `options.access.manage({ req }) === true` or results access (defaulting
to manage). It returns the same serialized access flags, effective flag defaults,
attribute keys, metric sources, page collections, collection titles, routes and
user context as the admin page. Every response is `Cache-Control: private, no-store`.
Results readers get the read-only results surface. While loading the drawer shows
a quiet loading sentence. Access failures show the existing forbidden sentence;
other failures show “Setup isn't available right now.” with **Open in a new tab**
and Retry. Version names summarize the canvas; traffic shares stay editable, and
adding, removing or renaming a version uses the sidebar.

Each object includes the test block and its **A/B tests** sidebar category. The
editor object also includes the outline plugin: it follows each block's active version and hides other version rows when Puck's row structure matches. Without mounted tabs it hides empty version slots
that the block's test doesn't use, while content in unused slots stays visible
with a warning. Both helpers accept `{ routes }`; the editor also accepts
`accent`. Use the host's Payload routes and the plugin's `theme.accent`.

#### Wiring Puck by hand

The separate pieces stay exported:

- `/puck`: `ExperimentSlot`, `createExperimentSlot({ routes })`,
  `EXPERIMENT_SLOT_TYPE` and `createExperimentSlotField({ routes })`.
- `/puck/editor`: `ExperimentSlotEditor`,
  `createExperimentSlotEditor({ routes, accent, surface })` and `experimentOutlinePlugin()`.

Register the render and editor blocks under the same `EXPERIMENT_SLOT_TYPE` key (import it from `/puck`),
add a sidebar category listing it, and add `experimentOutlinePlugin()` to Puck's
`plugins`. It composes with the host's outline override.

Routes default to Payload's `/admin` and `/api` when omitted. The existing
`ExperimentSlot` and `ExperimentSlotEditor` exports remain available with these
defaults. Hosts on non-default routes switch to the factories. The standalone
`createExperimentSlotField({ routes })` also accepts the host's routes.

Pass the same accent as the plugin's `theme.accent`: the editor cannot read
Payload config. Both use the same validator and report the same error for an
invalid colour. Without an accent the editor uses the neutral palette.

Load the editor stylesheet inside the Puck iframe. With Tailwind v4, add the
package import **after** Tailwind in the CSS that builds your editor iframe
stylesheet (the stylesheet listed in payload-puck's `editorStylesheets`):

```css
@import "tailwindcss";
@import "@delmaredigital/payload-experiments/puck/editor.css";
```

Alternatively, serve the exported `puck/editor.css` file from a public URL and
append that URL to payload-puck's `editorStylesheets`, after the host stylesheet.
The editor CSS includes its own light and dark palette, selected by
`data-theme="dark"` or the `dark` class on the iframe's `<html>`. The client component's CSS import alone
does not reach an iframe configured with `syncHostStyles: false`.

If Puck runs outside Payload's admin, the page needs Payload's admin styles (the plugin's tokens map onto them) and the plugin's admin styles, plus `data-theme="light"` or `data-theme="dark"` on `<html>`. Inside the admin all of this is already in place:

```css
@import "@payloadcms/next/css";
@import "@payloadcms/ui/styles.css";
@import "@delmaredigital/payload-experiments/admin/theme.css";
@import "@delmaredigital/payload-experiments/admin/ui.css";
```

Resolve the Puck data on the server with `resolveExperimentData` before
rendering it. The render component shows only the selected group's slot. The
editor lets you select a block experiment, edit each group's content, copy the
Original into a variant, or create an experiment. It warns when edits would
change content during a running test. `createExperimentSlotField` is available
from `/puck` if you need the experiment picker in another custom component.

The picker lists the 100 most recently updated block experiments.
Viewport exposure watches a fixed, invisible **100 px sentinel**
at the top of the slot and counts it when at least half is visible. The
sentinel stays the same size for short and tall content.

### Tag host content with a group

Add `createArmSelectField({ flagPoint: 'signup-form' })` from
`@delmaredigital/payload-experiments` to a host collection's fields. By default
the field is named `experimentArm`; it stores
`{ experiment: String(experimentId), arm }`.

Match host content on **`String(experimentId)` plus the arm key**, never on
the experiment slug. The field shows group labels, leaves out the holdout,
warns about tags from an earlier experiment, and lets you clear them. A running
experiment shows a warning before you change its content.

### Inside the admin

The experiment's edit tabs guide setup:

- **What:** what you are testing and why, including the flag point when needed.
- **Who:** who takes part, targeting, allocation, and space in a layer.
- **Groups:** the Original, variants and optional holdout, their percentages,
  settings, or page paths.
- **Metrics:** the main outcome, supporting metrics, guardrails, and planned
  duration.
- **Review:** saved setup checks, placements and preview links, recent traffic,
  and a duration estimate when enough information is available. Apply copies
  the suggested duration and sensitivity into the form; save before you start.

The **Results** view lets you select a round, read the verdict, compare groups,
check data quality, and see results over time with content-change markers.
Holdouts are measured without being compared during the test. Revenue results
show uncapped totals alongside any capped decision statistic. Recompute
requests fresh results. The experiment list shows status and a results summary;
round history and layer usage provide context in the admin.

Actions depend on the experiment's status and your permissions. **Unsaved
changes block actions**; save first so they use the saved experiment.

- **Start** runs a draft. **Start a new round** after stopping warns:
  “Starting again begins a new round; results restart.”
- **Stop** says: “Everyone will see the Original. Starting again begins a new
  round; results restart.”
- **Raise allocation** adds people without changing the group of anyone
  already taking part. Lowering allocation needs a new round.
- **Add a metric** adds a supporting metric or guardrail to a running test.
- **Decide** starts with the recommended group. Choosing the Original says
  “Everyone will see the Original.” Choosing a variant says everyone will see
  it, except an existing holdout, which keeps seeing the Original so you can
  measure the shipped change. When results need caution or you choose against
  the recommendation, enter a note and type the chosen group's label.
- **Release holdout** says the holdout will see the winner too and measuring
  since shipping ends.
- **Make it the content** copies the winner into page content or saves its
  settings as defaults, then archives the experiment. Failed page updates are
  listed with Retry. **Finish archiving** completes archiving when the content
  has already been updated.
- **Archive** closes a stopped experiment. **Discard winner** says: “Everyone
  goes back to the Original. The decision note is kept.” It requires typed
  confirmation. For code experiments, the action confirming that the developer
  has hard-coded the winner also requires typed confirmation before archiving.

### Known limitations (v1)

- Preview links open after a token request, so Safari's popup blocker may block
  them. Allow popups for the admin.
- “Raise allocation” is offered even at 100%.
- The metric picker in “Add a metric” lists 100 metrics.
- The Puck picker lists 100 experiments.
- Content-change markers are recorded on publish only (on save for collections
  without drafts).
- Results cover the whole round; breakdowns by segment or dimension are not
  available in v1.

### Limits

| Capability | Limit |
|---|---|
| Make it the content: localized collections | not supported yet |
| Make it the content: field defaults | An update-denied field empty in both versions may publish its default because Payload applies defaults when reading. |

## Theme

The admin inherits Payload's neutral palette by default. Set one host accent:

```ts
theme: { accent: '#1f3a68' }
```

`theme.accent` accepts `#rgb` or `#rrggbb`; empty or undefined uses the default.
The plugin derives darker hover/active fills (clamped to keep text contrast), a
contrasting focus ring, and an opaque 8% subtle tint.
In dark mode it raises HSL lightness when needed to reach 3:1 against the
reference dark surface, then selects white or near-black foreground text.
The WCAG 2.x gate requires at least 4.5:1 **foreground text on the accent fill**
in each theme (the accent is used as a fill, not as page text). A failing
colour is refused with its ratio. Status chips retain Payload semantic colours.
`deriveAccent` is also exported from `/puck/editor` for editor integrations.

## What counts as a win

The admin test page and editor Configure test drawer use the same form. **Goal** has a styled dropdown with a persistent chevron and **Choose a goal** placeholder. “The one thing you want more of. It decides the winner.” **Manage goals** stays beside the label. A primary click goal keeps the warning “A click shows interest, not the result you want.”

**Other goals (optional)** is collapsed when none is set and shows a count when configured, for example **Other goals · 2**. Each remaining goal appears once with one role: **Don't track**, **Watch**, or **Must not get worse**. “Watch: shown in results. Must not get worse: you're warned if a version makes it worse.” Choosing a main Goal clears its other role. There is no optional section when no other goals exist. Stored `metrics.primary`, `metrics.secondary`, and `metrics.guardrails` and server validation are unchanged.

Goals inside linked documents aren't shown. Goals added in code (data-xp-goal) work but aren't listed here.

## Click goals

Click goals use a goal's short name as their key (`click:<short-name>`). Add
`xpGoalField()` from the root entry to a host block or array row. People who
manage goals get one dropdown with "No click goal" and a "+ New click goal"
button for inline creation. A goal that no longer exists appears with "(missing)".
Everyone else sees the current goal as read-only text, or "No click goal" when
none is selected. Run
`payload generate:importmap` to register the picker. For Puck's `xpGoal` prop,
use `xpGoalPuckEditorField()` from `/puck/editor` in your editor config and
`xpGoalPuckField()` from `/puck` in your render config. Run the
host's `payload migrate:create`: each table using the Payload field (and its
version table) gains a nullable text column. Render the value on the actual
interactive element as `data-xp-goal={xpGoal}`; code can also set
`data-xp-goal="join"` directly. Define a click goal with that short name first.
For managers, a missing click goal blocks the save through the Payload field's
server validation, which checks again immediately if the goal was missing from its cache.
Draft saves are also refused when the collection validates drafts
(`versions.drafts.validate`). Goals in
related documents and keys placed only in code are invisible to the content
fairness check.

`ExperimentsProvider` records native clicks when its server assignments arm
click goals. Nested providers share one document listener; the deepest armed
provider supplies the route and pageview id. Enter on links/buttons and Space
on buttons count through the browser's native click. A focusable `div` needs
`role="button"` and the host's own keyboard handler. Beacons use `sendBeacon`
(with a keepalive fallback) so navigation/unload does not discard the click.
Click and exposure beacons share `events.rateLimit`; size the adapter for both.
New click goals are accepted within 30 seconds. A click goal may be primary;
primary and guardrail goals must appear in every tested version or outside all
of them. Secondary asymmetry warns, and results health checks published rows
again on every run.
