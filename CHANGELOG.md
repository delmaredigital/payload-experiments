# Changelog

All notable changes to this workspace are documented here, per package.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and both packages adhere to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### stats

#### Changed

- The README links to the documentation site, and npm's homepage link points there. Migration impact: none.

## [0.20.0-next.5] - 2026-12-25

### plugin

#### Fixed

- A scheduled test's main button is Open until the test starts, instead of View results, which led to an empty results page.
- On phones, the test setup page no longer scrolls sideways.
- On phones, a row's … menu on the Tests list opens inside the screen instead of running past its right edge.
- In Puck, selecting a running or scheduled Test block no longer moves the page under the pointer. The block's notice stays in the page in both states, so a warning about editing mid-test is shown even while you edit a block inside a version.
- A test that was just stopped no longer says "Collecting data." on its results page. It reads "Stopped before enough data was collected." and keeps the counts of people and conversions it reached. This also holds for a decided round, in the Decide dialog and in Puck's Test block, and the counts keep the Original's own name.
- The "…" menu in the results header opens inside the screen on phones instead of running off the right edge.

#### Changed

- The page picker shows Published as plain text. Only Draft and Changed pages get a badge, since those are the ones to check.
- Creating a test skips "What do you want to test?" when your site offers only one kind of test, and the next step no longer repeats the kind above its heading. With only one kind there is no Back button on the next step, and a page row names its editor only when the page type has two.
- New goals fill in their short name from the name you type. The short name now sits under Advanced for every kind of goal and stays fixed once the goal is saved, which a help line under it now says; its rules are unchanged.
- The goal form asks "Which is better?" with More or Less, instead of "Better when it goes".
- A goal's page lists the tests that use it with their status as plain text, and the header no longer repeats how many tests use it.
- Click anywhere on a test or goal row to open it. The row's button and its … menu still work on their own, and keyboard focus outlines the whole row.
- The Tests list says each status once, in the group heading. Status badges and colored dots appear only under Needs attention, the test type is plain gray text, and a row no longer repeats its group's name.
- The Tests and Goals lists no longer show a second breadcrumb row and Back to admin under the admin header. On the Goals list, the admin header now reads Tests › Goals.
- Warnings in the setup page's bottom bar no longer have a colored stripe on the left, and routine labels such as "Content ready" are plain gray text; only missing content keeps a colored label.
- A click goal shows one short warning under Main goal: "Clicks can include bots. For big decisions, use a goal your server records." The setup page's bottom bar no longer repeats it, nor does the Review step when you create a page test; the Start dialog still warns.
- A stopped test has one main button, Decide, with Start a new round beside it as a secondary button. A paused test's main button is Resume.
- The setup page says less: a section's status shows only in the section list (a blocked section still gets "!"), the share of people taking part is shown once, the time zone hint appears once, How long has one help line, and a locked test explains why once at the top instead of in every section. For a running test it reads "Most settings are locked while the test is running. Stop the test to change them.", since the name and the reason for testing can still be edited.
- In Puck's sidebar, Configure test is a secondary button whenever Start, Resume or Decide is offered, so each state has one main action.
- In Puck's sidebar, click anywhere on a version's card to show that version; the open version has a shaded background and a full outline instead of a thin bar at its edge. Clicking a version's name or share always lands in the field, even while a save is in progress or the test is running.
- In Puck's Test block and sidebar, routine statuses such as Running or Draft show as plain text; only Paused and Needs attention keep a colored badge.
- The test setup page's header shows the test type and routine statuses as plain gray text too, as the lists do; only Paused and Needs attention keep a badge.
- In Puck's Configure test drawer, Start, Stop, Pause, Add a goal, Decide and the other test actions now ask for confirmation at the bottom of the drawer instead of opening a second window on top of it. The form above is dimmed and paused until you answer, and the drawer can't be closed until then; the confirmation's buttons stay in view on small screens. Escape or Cancel returns you to the drawer.
- Results speak plain English. The headline now reads like "Shorter headline is winning: Clicks on Start free trial 60% higher (likely between 5% and 114%)." instead of "statistically better: +60% (CI +5% to +114%)". Results saved before this update are shown in the new wording too, built from their saved numbers: the verdict, the recommended version and every number stay exactly as they were. A saved result that lacks a number the new sentence needs keeps its old sentence. The Decide dialog and Puck's Test block show the same sentence as the results page. After shipping, when the likely range still includes no change, the sentence says there is no clear change yet instead of stating a direction, with the same numbers. When results can't be read, the next step fits who reads it: Refresh results where that button is, "Refresh results on the test's results page" elsewhere, and "Ask whoever manages this test to refresh the results" for people who can't refresh.
- In the results tables, "Lift" is now "Change" and "Confidence interval" is now "Likely range"; the chart is "Likely range over time". The "yes/no" and "amount" tags beside each goal are gone.
- The results header shows one main action (usually Decide) and a "…" menu with every other action. "Refresh results" and its "Updated …" time sit next to the Round picker, so the header no longer jumps when results arrive. "Back to setup" is gone: the test's name in the breadcrumb links to its setup.
- The results page repeats itself less: the People and Days cards are gone (both are in the header sentence; Bayesian tests keep "Chance to win"), and so are the guardrail tags under the verdict and the sentence that only restated the headline. When the headline already starts with "Since shipping …", the same words are no longer shown above it.
- Data quality shows a badge only for Watch or Problem; when everything is fine it says "OK" in plain text. A must-not-get-worse goal that is fine no longer has an "OK" badge either. The analysis method (sequential or Bayesian) is explained in Data quality instead of beside the Round picker. Too few people early in a running test is normal, so it gets no badge and the panel starts closed; once a round has ended it shows Watch once, on the panel heading, and the guardrail's "Too little data" tag appears only then.
- Click and browser-reported goals are mentioned once on the results page, in Data quality: "Clicks can include bots. For big decisions, use a goal your server records." The warning banner in the results header (shown twice on a stopped test) and the extra "A click shows interest…" paragraph are gone.
- On phones, the results tables put the change right after the version name, so it can be read without scrolling sideways.
- While a screen loads, it shows gray placeholder bars in the shape of what is coming (rows on Tests and Goals, the section list and cards on a test, the verdict card and a table on results) instead of a "Loading…" line, so the content takes their place without moving. Results load in one step instead of showing the header first, and the title and breadcrumb show a bar rather than "Test" or "Goal" until the name loads. A new goal's form appears at once, and the Goals list's placeholder rows leave out the … button for people who can't manage goals. Screen readers still hear "Loading tests…" and the like, and the bars hold still if your system asks for reduced motion.
- Refreshing results keeps the current numbers in place; "Refreshing…" is no longer a line that pushes the page down (screen readers still hear it).
- The results header holds still: "Edit on page" is there from the first frame, and while a status change is being checked the main action and the "…" menu stay in place, disabled, instead of disappearing. The test kind and routine statuses such as Running or Stopped are plain gray text ("Page block · Running"); only Paused and Needs attention keep a badge.

- In the results tables, a group nobody has seen yet shows a gray "—" instead of 0.0%, and every empty cell uses the same gray dash.
- A stopped, decided or archived round's results read in the past tense, without advice to keep collecting. Refresh results disappears once the numbers can no longer change (24 hours after the round ends, when late events stop counting).
- A scheduled test's results page says "Results appear after the test starts." instead of showing an empty Round picker.
- The results loading placeholder is the height of the card that replaces it, and the header keeps a space for the people count, so nothing moves when results arrive.
- On phones, the test page header keeps the test type and status together under the title.
- A goal's page shows each test's status the way the Tests list does, so a test that starts later reads Scheduled.
- Goals are described in plain words: "once per person" and "every time" replace "Yes/no" and "Count", and the test page shows a goal by its name alone. Only "Less is better" is spelled out, since more is the usual case.
- Actions that can't be used are hidden instead of shown grayed out: "Let more people in" is gone once everyone takes part, and a goal in use has no Delete button, just a line saying to remove it from its tests first. Goals are deleted from their own page; the Goals list no longer has a delete menu.
- The setup page's bottom bar holds only the status and the actions. Notes that don't block starting, such as a click goal outside the test's block, sit in the section they concern; setup problems are written once, in their section, with one "Fix N things before you can start" link in the bar. "Refresh readiness" is now "Check again".
- "You can delete this test after it is archived." appears only next to Archive.
- The goal section of a running test no longer shows its own lock hint or the "Choose Must not get worse…" instruction, which can't be followed while it is locked.
- In Puck's Configure test drawer, section numbers line up with their headings, the section list wraps instead of being cut off, and the action bar is hidden while a confirmation is open.
- The Add a goal dialog drops its two help lines, and Start shows a single bots note as one plain sentence, the short one for click goals.
- A goal's page has the same Tests › Goals trail while it loads and once it has loaded.
- The readiness response has a new optional field, `browserWritablePrimaryClick`, set when the main goal is a click goal that visitors' browsers report.

- The Decide dialog says when there is no clear winner yet, naming the version that is ahead, if any, and that it could be chance.
- Changes and likely ranges in the results tables use one decimal throughout ("−0.9% to +101.6%" instead of "−0.87% to +101.6%").
- The Goals list shows how a goal counts only when it is "Every time" or "Amount".
- The test page and results headers show the test type and status with the same separator, and on phones the breadcrumb stays on one line, shortening the middle step if needed.
- In Puck's Configure test drawer, the Versions section uses the same columns as the test page.
- A running test's click-goal note no longer says the test can still start.
- Round summaries from the results endpoint include `direction: 'decrease'` on less-is-better goals.

Migration impact: none.

## [0.20.0-next.4] - 2026-12-23

### plugin

#### BREAKING

- Requires Payload `>=4.0.0-beta.15 <4.0.0-canary.0 || >=4.0.0-rc.0 <5` (was `>=4.0.0-beta.0`, and canary.37 or later). Payload published beta.15 with critical security fixes, so earlier betas and all canary builds are no longer supported. The other minimums now match beta.15's own: Next `>=16.4.5 <17` (was `>=16.4.1`), React / React DOM `>=19.3.1 <20` (was `>=19.2.1`) and Node `^24.22.3 || >=26.13.1` (was `>=24.22.1`; Node 25 is no longer accepted). `@payloadcms/translations` follows the same range.
- Host step: upgrade `payload`, `@payloadcms/db-postgres`, `@payloadcms/next` and `@payloadcms/ui` to the same exact release, along with Next, React and Node, then run `payload generate:importmap`.
- Migration impact: an existing database needs Payload's own row ID migration, because beta.14 changed how array and block rows are stored. It affects the plugin's `xp_experiments_arms`, `xp_experiments_targeting`, `xp_experiments_targeting_arms` and `xp_experiments_schedule_windows` tables, your own array and block tables, and the `<collection>_sessions` table of collections that use Payload's login. The row's public ID moves to `_uuid`, and `id` becomes a generated key.
  1. While still on your old Payload version, make sure the latest migration snapshot matches the database. Back up the database.
  2. Set `push: false` on the adapter and upgrade the packages.
  3. Run `payload migrate:create --file @payloadcms/db-postgres/row-ids`, before you create any other migration.
  4. Run `payload migrate:create` for the remaining schema changes, review both files, then run `payload migrate`.

  Coming from Payload 3 with localization and drafts, first add the status copy from the upgrade guide to the second migration. Without it, Payload 4 turns every published document in those collections into a draft.

  Host SQL that reads a block or array row's public ID must read `_uuid`. See the [Payload 4 upgrade guide](https://plugins.delmaredigital.com/docs/experiments/payload-4).

#### Fixed

- A bulk edit or bulk delete that would remove every published place of a running test is refused for all of those pages again. Payload 4.0.0-beta.12 began copying the query of bulk operations, so the plugin checked the pages one at a time: some pages changed before the last one was refused. Migration impact: none.
- Lists in the editor's test panel, such as Main goal, can be used with a mouse again. A click on an option closed the list without choosing it; only the keyboard worked. Migration impact: none.

## [0.20.0-next.3] - 2026-12-04

### plugin

- Includes [plugin 0.5.4](#054---2026-12-04) for Payload 4: minute-precision schedule pickers, more room in setup and Review, and a clearer length hint. Migration impact: none.

## [0.20.0-next.2] - 2026-12-04

### plugin

- Includes [plugin 0.5.3](#053---2026-12-04), [0.5.2](#052---2026-12-04) and [0.5.1](#051---2026-12-04) for Payload 4. Editors can pause and resume tests, schedule when they run, build audiences from earlier tests, and publish content independently in each language.
- Migration impact is the same as [0.5.0](#050---2026-12-04). Hosts upgrading from `0.20.0-next.1` also apply the intervening upgrade steps for [0.4.0](#040---2026-12-03).

## [0.20.0-next.1] - 2026-11-04

### plugin

- Includes every Payload 3 line change through 0.3.0-rc.4 (see 0.2.0-rc.6 to 0.3.0-rc.4 below), for Payload 4. Hosts upgrading from 0.20.0-next.0 follow those sections: `linkIdentity` callers supply `verified` (0.3.0-rc.1 BREAKING), run `payload migrate:create` for the 0.3.0-rc.1 columns, and run `payload generate:importmap` (the Tests nav slot moves to `/admin/rsc#TestsNavLinkServer`). Migration impact: as in 0.3.0-rc.1; nothing new for Payload 4.
- Changed for hosts on 0.20.0-next.0: the admin accent returns from blue (`--color-border-selected`) to Payload's neutral inverse (`--color-bg-inverse`), as on the Payload 3 line, and `--xp-version-fifth` is removed; version colours now come from `--xp-series-*`. Hosts that override either token update their overrides.
- Fixed: a host `theme.accent` is now checked and adjusted against Payload 4's dark surface (`#2c2c2c`), not Payload 3's.

## [0.20.0-next.0] - 2026-11-03

### plugin

- Includes every Payload 3 line change through 0.2.0-rc.5 (Tests sidebar group and dashboard cards, preview links fix; hosts run `payload generate:importmap`).
- Added the Payload 4 prerelease line, published under `next` from `payload-4`. The Payload 3 line remains on 0.2.x (`latest`/`rc`); 0.20.x keeps the release lines distinct. Stats remains unchanged at 0.1.0.
- Requires Node `>=24.22.1` and a matching set of Payload packages in `>=4.0.0-beta.0 <4.0.0-canary.0 || >=4.0.0-canary.37 <5` (tested with exactly `4.0.0-beta.6`). Next `>=16.4.1 <17` and React / React DOM `>=19.2.1 <20` retain their existing security floors.
- Ported admin aliases and the isolated Puck editor palette to Payload 4 semantic color, radius and typography tokens. The established 20px layout spacing remains literal because v4 spacers jump from 16px to 24px. `--xp-font-body` uses `--font-body` to retain Payload's loaded font and sans-serif fallback. `--xp-accent` changes from grey (elevation-500) to blue (`--color-border-selected`), including the second version swatch and chart zero line. The fifth version uses `--xp-version-fifth` → `--color-bg-component` (solid purple in both themes), distinct from green, blue, yellow and red; it no longer uses the translucent input border.
- Stated Payload 4's `validate` access operation explicitly with the same policy as `update`. On-demand create validation applies experiment defaults; update validation enforces the stored experiment's locks. These hooks perform no writes during validation. Host content-change capture skips validation, so a host `payload.validate` call issues no plugin SQL.
- Ported collection/field access arguments, registered block references and draft-preview user forwarding to the v4 API. Payload 4 defaults Local API `overrideAccess` to `false`; all plugin calls already state their access posture explicitly.
- Disabled Payload 4’s default authorship fields on plugin data to preserve its schema. Making content on host collections recognizes Payload-managed authorship, omits it from copied data and lets Payload stamp the acting user; host-defined field access stays enforced.
- Disabled versions on every plugin collection and global except Tests, which keep their version history (`maxPerDoc: 50`) and Restore. Payload 4 enables versions by default; the plugin opts out to avoid version tables for its other data. The sanitized-config unit gate checks that opt-out without generating a schema or connecting to a database.

### BREAKING

- Host step: upgrade Node and install `payload`, `@payloadcms/db-postgres`, `@payloadcms/next` and `@payloadcms/ui` at the same exact v4 release (the beta packages pin each other). Pin this plugin to `0.20.0-next.0` and regenerate the host import map.
- Migration impact: hosts own migrations. Run `payload migrate:create` and review the v4 adapter diff. The plugin's own tables and enums (`xp_*`, `_xp_experiments_v*`, `enum_xp_*`, `enum__xp_*`) are unchanged from 0.2.x; any plugin DDL in your migration is unexpected. The upgrade diff comes from Payload core 4 and v4's default authorship and versions on the host's own collections. Plugin collections other than Tests, and `xp-state`, must have no version tables; Tests keep `_xp_experiments_v`.
- Payload 4 peers `graphql ^16.8.1`. This plugin uses `graphQL: false` and never imports GraphQL, so it adds no GraphQL peer; hosts that enable GraphQL must satisfy Payload's peer themselves.
## [0.5.4] - 2026-12-04

### plugin

#### Fixed

- Start and end date pickers show hours and minutes. Saving other schedule settings preserves the exact times already saved.
- Schedule fields, setup controls, and Review checklist actions have more room, including on narrow screens.
- When a chosen goal has too little past data to suggest a test length, How long explains why and suggests the four-week default.

Migration impact: none.

## [0.5.3] - 2026-12-04

### plugin

#### Removed

- Removed `TestsNavLink` and `TestsDashboardCards` from `/admin/client` and `TestsNavLinkServer` and `CollectionListRedirect` from `/admin/rsc`. Migration impact: none for hosts whose import map was regenerated since 0.4.0 (`payload generate:importmap`). If the map still imports one of these components, the build fails. Regenerate the import map.

## [0.5.2] - 2026-12-04

### plugin

#### Fixed

- Placement status shows the latest draft path for a language that has never been published and keeps the stored path for a language that is or was published. Migration impact: none.

## [0.5.1] - 2026-12-04

### plugin

#### Added

- Collections with per-language publication status (`versions.drafts.localizeStatus`, the Payload 4 default for localized drafts) are supported. Each language's publish, unpublish and restore is checked against the tests that serve that language, a page counts as published while any language is published, and edits published during a test are recorded per language. The plugin no longer refuses to start on these collections. Migration impact: none.

#### Changed

- npm's homepage link points to the product page. Migration impact: none.

## [0.5.0] - 2026-12-04

### plugin

#### BREAKING

1. Run `payload migrate:create` in the host app and apply the migration with `payload migrate`. The migration makes these schema changes.

   - Adds `paused` to the experiment and experiment-version status enums. Adds pause fields (`pausedAt`, `pausedBy`, `pauseReason`), schedule fields (`schedule.startAt`, `schedule.endAt`, `schedule.timeZone`), and claim bounds (`claimFrom`, `claimTo`) to experiments and their versions.
   - Adds schedule-window tables (`xp_experiments_schedule_windows`, `_xp_experiments_v_version_schedule_windows`) and round JSON columns (`pauses`, `schedule`, `schedule_changes` on `xp_phases`).
   - Adds `kind`, `sourceExperiment`, `sourcePhase`, `goalMetric`, `goalCompleted`, and `include` to targeting rows and their versions, plus the `xp_experiments_targeting_arms` and `_xp_experiments_v_version_targeting_arms` tables for selected versions. Adds the targeting enums, defaults existing rules to `attribute`, and makes `attribute`, `op`, and `value` nullable for cohort rows.
   - Adds `xp_cohorts` for audience build state and `xp_cohort_members` for membership and entry/exit timestamps, with the cohort state enum, indexes, and Payload's locked-document relationships for both collections.

   Migration impact: required for every host.

2. Set `timeZone` to an IANA time zone such as `America/New_York` in `createExperimentsPlugin` if you use schedules. Migration impact: plugin configuration for hosts using schedules.
3. Set `cohorts: { proxyLookup: true }` in `createExperimentsPlugin` and `lookupCohorts: createPostgresCohortLookup({ pool })` in `defineExperimentsProxyRuntime` if you use audiences from earlier tests. Migration impact: plugin and proxy configuration for hosts using earlier-test audiences.

[Full upgrade instructions](https://plugins.delmaredigital.com/docs/experiments/upgrading)

#### Added

- **Pause** a live test with an optional reason. Everyone sees the Original while the test is paused, and the test records no exposures. **Resume** continues the same round with the same assignments and results. Paused tests keep their claim on the place they run. Migration impact: the pause status and fields in the upgrade above.

- **Schedule** a test to start at a future date and time, and optionally set an end date. The test starts and stops serving versions at the configured times. After the end date, the next results run marks a running test stopped and records the scheduled end time. A paused test that reaches its end date is stopped when you choose **Resume**. Use **Change end date** to adjust or remove the end date, or **Cancel schedule** before the test goes live to put it back exactly as it was: Draft if it had never run, otherwise Stopped with its previous round. Migration impact: the schedule and round history fields in the upgrade above.

- **Recurring hours** let a test run on selected days and times in its time zone, including overnight. The windows are strict. Outside them, everyone sees the Original and the test records no exposures. Migration impact: the schedule-window tables in the upgrade above.

- Tests can share a page path, flag point, or traffic group when their overall date ranges do not overlap. Conflict checks use the overall start and end dates even when recurring hours differ. Existing claims use the round's start date and have no scheduled end. Migration impact: the claim bounds in the upgrade above.

- Planned duration, results progress, and time-to-answer estimates count active days. Results exclude exposures from inactive time. A conversion during inactive time can still count if it follows a prior exposure, falls within its attribution window, and occurs before the round ends. Results show `paused-share` when manual pauses exceed 25% of elapsed round time and `schedule-population` to describe visitors covered by recurring hours. Existing snapshots remain readable. Migration impact: the round timing fields in the upgrade above.

- Under **Who takes part**, use **Add people from an earlier test** to include or exclude people who saw selected versions in a specific round, optionally filtering by whether they completed a goal. Eligible rules can use a live source and refresh through the results cron. Rules for people who didn't complete a goal wait until 24 hours after the earlier round ends. Setup shows an estimated audience size when available. Round dates read in the site's time zone; people who can't read the earlier test's results see only **Latest round**. If Start needs more time, choose **Build the audience** and then start the test. Results report people who left the audience after exposure (`snapshot.exposures.cohortExits`). They see the Original afterward and stay in the results. Migration impact: the audience schema and opt-in configuration in the upgrade above.

- The proxy batches earlier-test audience checks into one Postgres lookup when needed, including linked identities across devices. A missing, failed, or timed-out lookup serves the Original without recording exposures for the affected tests. The signed `xp_c` cookie caches membership answers for closed source rounds for up to 24 hours, is limited to 1 KB, and is bound to the visitor and user IDs. Migration impact: wire `lookupCohorts` as described above when using earlier-test audiences.

- The management API adds `POST <apiRoute>/xp/experiments/:id/{pause,resume,reschedule,cancel-schedule,build-cohorts}` and `GET <apiRoute>/xp/cohort-sources`. The package root exports `isValidTimeZone`, `CohortRule`, and `FrozenCohortRule`. `/runtime/proxy` exports `createPostgresCohortLookup` and `CohortLookup`. Migration impact: update API allowlists or rate-limit rules if your host applies them. Update exhaustive handling of `Status`, `RefusalCode`, and `SnapshotHealth` if you use these types.

- The `cohort-no-exposures` health item flags a running audience-targeted test that has zero exposures after an hour of active time and points to the proxy wiring. Migration impact: none beyond the audience setup above.

#### Changed

- The README opens with links to the documentation site and an animated example of the editor, and npm's homepage link points to the docs. Migration impact: none.

## [0.4.1] - 2026-12-04

### stats

### plugin

#### Fixed

- The test panel in the page editor no longer logs a React key warning. Migration impact: none.

#### Security

- The workspace lockfile now pins patched versions of transitive build and test dependencies (cross-spawn, dompurify, esbuild, minimatch, next, undici, uuid). None of them ship in the published packages, so hosts have nothing to do. Migration impact: none.

## [0.4.0] - 2026-12-03

### stats

### plugin

First stable release. A/B testing for Payload CMS and Next.js that runs in your own app and Postgres database, with no outside service: test a block on a page (in Puck or a Payload blocks field), a whole page against another page, or a setting. Editors set up, run and decide tests in the Tests admin; goals cover outcomes such as signups and named clicks on buttons and links; the Puck Test block creates a test and shows its setup and results in the editor. The release candidate sections below record each change.

- Fixed: admin dates read in American order (Dec 3, 2026) and in the viewer's own time zone; a test started in the evening no longer shows the next day. Migration impact: update host tests and screenshots that match plugin date strings.

- Fixed: the new-test wizard labels its steps by editor when a page type supports both the Puck editor and the page editor. For page types that use only the page editor, the wizard says to open the page before choosing a block. Migration impact: update host tests and screenshots that match plugin UI strings.

- Fixed: status, readiness, validation, copy and block messages use the test's own control label instead of always saying "the Original". Migration impact: update host tests and screenshots that match plugin UI strings.

- Fixed: the running results verdict gives the planned end and explains when current traffic may require more time. Repeated recommendations were removed. Migration impact: update host tests and screenshots that match plugin UI strings.

- Fixed: the Days tile and Tests list count the start day as Day 1 and cap the count at the planned duration. Migration impact: update host tests and screenshots that match plugin UI strings.

- Fixed: Results show Chance to win only for Bayesian analyses. Migration impact: update host tests and screenshots that match plugin UI strings.

- Fixed: the Puck **Configure test** drawer shows which versions have content on the canvas, including before the page is saved. Migration impact: none.

#### Added

- The results endpoint's `phases[]` entries include `plannedDurationDays` for test rounds. Migration impact: none.

## [0.4.0-rc.11] - 2026-12-03

### plugin

- Changed: running-test actions are ordered **Decide**, **Add a goal**, **Let more people in**, and **Stop** in the test list, setup, results, and Puck sidebar. Decide is primary, and Stop is destructive and last. Results puts **Back to setup**, **Edit on page** when available, and **Refresh results** in the header, with the last update time. The running-test list counts the start day as Day 1. Migration impact: none.

- Changed: Tests, the new-test wizard, setup, results, Goals, and both goal forms have consistent breadcrumbs and browser tab titles. The wizard keeps the selected test kind in view with a **Change** link and puts **Back** beside the next action. Migration impact: none.

- Changed: locked sections explain the lock once and hide controls that cannot be used, such as adding, splitting, or removing versions. Locked values stay readable. The goal section still explains how to add a goal while a test runs, and the flag point explains when it was set. Setup shows human-readable advanced values, the planned end date in place of locked duration guidance, a clearer page link, and the current setting value. At 100% participation it says everyone who matches the audience takes part. Migration impact: none.

- Changed: setup, confirmations, and results verdicts, comparisons, and recommendations use the control version's saved label. Setup, results, and goal usage share the labels **Main goal**, **Also tracked**, and **Must not get worse**. Migration impact: update host tests and screenshots that match plugin UI strings or exact accessible names.

- Changed: **Decide** asks for a **Winning version** with the placeholder **Choose a version** and labels the optional note **Decision note (optional)**. It warns when there are no exposures or no results snapshot, and **Decide anyway** lets the editor confirm the choice. **Add a goal** explains whether there are no goals or every goal is already attached, and offers **Create a goal** with a return link to the test. Migration impact: none.

- Fixed: comboboxes have a single accessible name, version articles use their visible labels, and open dialogs make the page behind them inert, including the sticky test action bar. Migration impact: none.

- Added: search the Goals list by name, open a goal by its name, and use its row menu for available actions such as deleting an unused goal. **Measured by** shows friendly source labels, including host-registered events, on both goal forms. Goal dropdowns use the same comboboxes as test setup. Migration impact: tests that use native select helpers on goal forms should choose an option from the combobox instead.

- Changed: existing goals autosave and show save status. **New goal** derives **Short name** from **Name** until you edit it yourself and uses **Create goal** to submit. **Count results for (days)** takes whole days and preserves existing fractional-day windows until edited. Revenue goals always use a percentile or fixed cap, with the largest 1% limited by default. **Don't limit** appears only on goals that may be uncapped. Results explain the cap configured for the round. Migration impact: `attributionWindowHours` still stores hours and cap fields retain their stored types. No schema migration is needed.

- Changed: the Puck sidebar hides **Copy [version] here** and **Split evenly** when versions are locked, shows one running notice, and gives **More**, **Collecting**, and **Refresh** a shared row. The block's display label is **Test block**. Migration impact: the block slug and Puck type key stay the same.

- Recommended: upgrade to payload-puck 0.12.6 to fix the 0.12.5 dark-mode regression that made the Outline, Audit, and History panels hard to read in the Payload admin. Migration impact: update the host's payload-puck dependency if you use it. This is a recommendation and adds no peer requirement.

## [0.4.0-rc.10] - 2026-12-02

### plugin

- Changed: manage test actions from setup, results, or a row menu in All tests. Stopped tests have their own group, and archive and delete confirmations explain what happens to visitors, content, and results. Starting the first round or a new round always asks for confirmation and shows any readiness warnings. Irreversible actions use the destructive confirmation style. Admin and Puck confirmations share keyboard focus and refusal handling. Migration impact: none. See BREAKING if you mount `TestsSurface` directly.

- Added: whole-page tests can copy the Original into a draft for a version. Omit `pages.collections[].copy` or set it to `false` for manual setup. Set it to `true` for inferred addresses backed by a unique text field, or pass `{ overrides(doc, { req, path, suffix }) }` to customize fields for the proposed address. The callback can run more than once and must be read-only. Return `null` for manual setup. The manual wizard uses numbered steps in place of `copyHint`. `copyUrl` and `copyLabel` still customize the manual link. Migration impact: none. Enabling copying is opt-in and needs no schema migration.

- Added: `GET <apiRoute>/xp/experiments/:id/duplicate-original?arm=<key>` returns a `CopyPagePlan` with `title`, `path`, `phase`, `updatedAt`, `originalId`, and `originalUpdatedAt`. `POST` to the same route sends that plan plus `arm` and requires `x-xp-if-updated-at` to equal the plan's `updatedAt`. The response is `CopyPageResult` with `{ doc, copy: { id, title, path, editorUrl } }`. Both types are exported from the package root. The routes require `access.manage` and use the editor's collection access. Migration impact: none.

- Added: `GET <apiRoute>/xp/experiments/:id/version` requires `access.manage` and returns `{ updatedAt, status, phase }`. A visible, active test page polls it about every five seconds for changes from other browsers. Tabs in the same browser notify one another after plugin saves and actions. If you apply WAF or rate-limit rules to `/api/xp/*`, allow the version route and its polling cadence on your configured API route. Migration impact: none.

- Added: `GET <apiRoute>/xp/pages` supports `mode=block` for registered Payload blocks and Puck collections. New test uses the same searchable, paged picker for block and whole-page choices. Lists use the latest readable drafts where supported, keep the published address for whole-page selection, and sort by `-updatedAt` with `-id` as a tie-breaker or as the sole sort for collections without timestamps. `PagesResult` adds optional `totalDocs`, `pagingCounter`, and `pageLimitReached`. Its `PageRow` adds optional `address`, `draftAddress`, `status`, `updatedAt`, `editor`, and `editorUrl`. Exact `path` lookups retain the basic row shape and can now find readable drafts. Migration impact: none. Custom pickers can consume the new fields and should expect the new list order.

- Changed: `POST <apiRoute>/xp/experiments/:id/add-metric` accepts optional `phase` in `AddMetricBody`. It returns HTTP `409` with code `round-changed` if the reviewed or initially read round changes before the write. Migration impact: custom clients should refresh the test before retrying a round conflict. Existing request bodies remain valid.

- Changed: `GET <apiRoute>/xp/editor-surface` can return `copyEnabled: true` for opted-in `pageCollections` entries. Whole-page preflight can identify a readable draft-only page at a conventional address even when the host lookup only returns published pages. Migration impact: none.

- Fixed: the test page preserves unfinished edits during live updates and rechecks readiness when you return after editing a linked page. Quick successive edits in the same tab save in order. If a saved value changes while you edit it, choose **Save my edit** or **Use saved value**. Migration impact: none.

- Fixed: a throwing host `admin.editorUrl` callback falls back to the collection editor for the affected picker row. Migration impact: none.

- Fixed: the Puck sidebar rechecks readiness after a successful page save, publish, or unpublish notice. Use payload-puck 0.12.5 or later for immediate refresh. While a placement notice is visible and the editor tab is active, checks continue about every four seconds. Migration impact: none. Older supported Puck versions refresh on the next check.

### BREAKING

- Changed: `RefusalCode` gains `copy-unavailable`, `copy-not-enabled`, `copy-no-access`, `copy-unique-field`, `copy-orphaned`, and `transaction-lost`. These additions also flow through `ErrorEnvelope` and the `code` on the refused branch of `StartExperimentResult`. Migration impact: update exhaustive TypeScript switches and records over these unions. No schema change is needed.

- Changed: `/admin/client`'s `TestsSurface` accepts `blockPageCollections` in place of the `pages` prop. The new prop describes collections with `{ slug, label, editors }`, where each editor is `puck` or `blocks`. The picker loads rows through `/xp/pages`. Migration impact: if you mount `TestsSurface` directly and supply `pages`, pass collection metadata as `blockPageCollections`. The plugin's registered views already supply it.

## [0.4.0-rc.9] - 2026-12-02

### plugin

- Added: results warn when the share of visitors taking a browser-reported action within seconds of arrival differs substantially across versions. Page design or automated traffic can contribute. Valid pre-rc.9 IDs count as returning visitors, including after the proxy upgrades their cookies. The warning leaves counts and verdicts unchanged. Migration impact: timing uses the existing event attributes field. See BREAKING for readers of `SnapshotHealth`.

- Added: setup, readiness, and results explain when the primary goal is reported by visitors' browsers. Preflight can return `browserWritablePrimaryId`, and results can mark a round's `metrics[]` entries with `browserWritable: true`. Migration impact: none. These fields are optional, and neither needs a schema change.

- Changed: visitor cookies carry signed issue and renewal times. Until the cutoff, the proxy upgrades a valid older cookie without changing its visitor ID. The proxy renews active cookies without changing the ID, and the server checks expiry against the signed renewal time. Migration impact: see BREAKING for the cookie settings and rollout steps.

- Changed: a new visitor ID is issued before the first eligible document request or App Router client-side navigation renders, including a refresh after consent. Bots, HEAD requests, marked prefetches, and other subresource requests leave issuance capacity unused. When issuance is refused, visitor tests serve the Original without an exposure. Signed-in visitors without a visitor cookie keep their user-test assignments and can send browser events for those tests using their verified account. Migration impact: see BREAKING for the limiter and Next.js configuration.

- Changed: browser event requests use Fetch Metadata when present and fall back to the configured public origin when an older client supplies `Origin` or `Referer`. Same-origin requests work on preview and alternate domains. Origin refusals produce a rate-limited server warning with a drop count. An invalid `events.origin` is rejected. Startup warns if `events.origin` is omitted and Payload's `serverURL` provides no usable origin. Migration impact: see BREAKING for origin configuration. No schema change is needed.

- Changed: the test page keeps the saved status current while you work, including when you return to the tab. The test page and Puck keep unfinished edits during refreshes. If a saved value changed, you can choose to save your edit or use the saved value. Traffic percentages for all versions are submitted in one save. You can copy or discard edits to fields that become locked. Start waits for unfinished edits, and Stop stays available for a running test. A collection PATCH refusal with code `stale-edit` now says “This test changed. Read the latest settings and try again.” Puck shows “This test changed. Check the saved settings and try again.” Preflight's optional `document` field reports the saved `status`, `phase`, and `updatedAt` used for the check. The `start`, `stop`, `allocate`, `decide`, `archive` (including discard winner), `release-holdout`, `release-pages`, and `make-content` REST actions accept an optional `phase` and return HTTP `409` with code `round-changed` if the saved round has changed. The package root exports `RoundBody` for this request field. Migration impact: match refusals by code if your client compares message text. Clients can opt into round checks. No schema change is needed.

- Changed: traffic-split guidance names automated traffic as a possible cause of a sample-ratio mismatch. Migration impact: none.

- Fixed: `trackConversion` scopes the idempotency key to the event name. Migration impact: see BREAKING for the writer rollout.

### BREAKING

- Changed: the plugin and proxy require explicit rate-limit decisions for browser events and visitor ID issuance. Migration impact: set `events.rateLimit` in `createExperimentsPlugin` and `rateLimitUnit` in `defineExperimentsProxyRuntime`. Limit events by the verified `unitId` and `unitType`, with a higher cap by trusted client address sized for shared networks. Limit issuance by trusted client address. Pass `false` for an option only if an upstream control limits those requests. If a limiter fails, its requests are refused until it recovers. Hosts adopting the [Postgres helper](https://plugins.delmaredigital.com/docs/experiments/installation#rate-limit-browser-traffic) must create its table in a host migration and schedule cleanup. The plugin schema needs no migration.

- Changed: every experiment signing secret, including previous rotation keys, must be at least 32 characters. Migration impact: replace shorter keys in your host configuration. Visitors whose cookies were signed with a removed key receive new IDs on their next eligible navigation when issuance is allowed.

- Changed: browser events must be served on the page's origin. Migration impact: serve the events route on each page's origin and preserve `Sec-Fetch-Site`, `Origin`, and `Referer`. Set `events.origin` or Payload's `serverURL` to a public HTTP(S) origin without a path for clients without Fetch Metadata. Behind a reverse proxy, configure the forwarded host and protocol to reflect the browser-facing origin. No schema migration is needed.

- Changed: the proxy enrolls eligible visitors on App Router client-side navigation as well as full page loads. Migration impact: set `skipProxyUrlNormalize: true` in Next.js to preserve the navigation headers. Without it, visitors following in-site links or continuing after consent without a full page load wait until the next full page load to enroll. Disable full prefetch on covered routes, including `prefetch={true}`, `router.prefetch` with full kind, and dynamic prefetch on hover. Full prefetch can issue an ID and record an exposure for a `render` test before the visitor opens the page. A server action redirect or a Pages Router data request leaves issuance to the next eligible page request. No schema migration is needed.

- Changed: the visitor cookie lifetime is capped at 400 days and defaults to 365. Migration impact: set `cookie.maxAgeDays` to at most 400 in `defineExperimentsProxyRuntime` if you override it. Use matching cookie settings in the proxy and event handler. Lowering the lifetime can expire timed cookies issued or last renewed at least that long ago. At 00:00 UTC on January 7, 2028, pre-rc.9 visitor IDs expire in both legacy and upgraded cookies. Those visitors get a new ID on their next eligible navigation when issuance is allowed. `cookie.legacyCutoff` can move the date earlier. Plan around the cutoff if you have active tests with pre-rc.9 visitors.

- Changed: a previous-release proxy rejects the new visitor cookie and can issue a second ID during a mixed deployment, rollback, or deployment pinning such as Vercel Skew Protection. Migration impact: deploy proxies and event handlers together. Adopt the release before starting tests, stop active tests for the upgrade, or disable deployment pinning during the rollout. No data backfill is needed.

- Changed: `trackConversion` requires a coordinated writer rollout. Migration impact: drain older `trackConversion` writers before upgraded writers use the same event table. Retained rows still deduplicate same-event retries. No schema change or backfill is needed.

- Changed: `SnapshotHealth` and `RefusalCode` gain `rapid-browser-events` and `round-changed`, respectively. Migration impact: update exhaustive TypeScript switches and records over these unions. No schema change is needed.

## [0.4.0-rc.8] - 2026-12-01

### plugin

- Added: preflight responses can include `contentLocales` (selected content language and configured labels), `placements[].localeCodes` (codes for the grouped placement), and `placements[].partlyFilledSlots` (versions filled in only some of a draft’s blocks). Migration impact: none.

- Added: when the Tests summary reports `next.code: "empty-slot"`, `next.detail.missing` lists the versions missing content on published pages. The optional `next.detail.draftReady` lists which of those versions have content in every affected block in the matching saved drafts. The Tests home cards use this to tell editors when to publish. Migration impact: none.

- Added: deploy and seed scripts can start a test by ID or slug with `startExperiment` from `/rsc`. It runs the same readiness checks as the Start button. Pass `onlyIfNeverStarted: true` to require a draft with no prior round. A failed check returns `first-start-only` with typed `detail: { status, phase }` from the read under the experiment lock. By default, a stopped test can start a new round with a fresh seed. On success it returns the new round number, committed manifest revision, and any revenue-cap warnings. The warnings use the same `{ metricId, message }` shape as the Start endpoint's `detail`. `StartExperimentResult`, `StartExperimentFirstStartDetail`, and `StartExperimentWarning` are exported from the package root. Call Start after committing the script's own transaction. An open transaction on the supplied request returns the `transaction-open` refusal. A thrown `commit-unverified` error means Start may have committed. Read the test's current status before retrying. Migration impact: none.

- Fixed: experiment transitions and test deletion use the same lock when callers capitalize a UUID or add leading zeros to a serial ID. Plugin-owned transitions, including `startExperiment` and Make Content writes, explicitly use PostgreSQL `READ COMMITTED` so reads after a lock wait see the preceding commit. Migration impact: see BREAKING for the host configuration requirement.

- Fixed: when a content-change audit encounters unsupported isolation, it logs the reason once per transaction and skips the marker. With an unsupported isolation level, operations that require a supported level raise a public `500` error with a plain message for editors. This includes saves that hit a placement guard's isolation check before the audit runs. The server log includes the configuration fix. Migration impact: see BREAKING for the host isolation requirements.

- Changed: the plugin is developed and tested against payload-puck 0.12.2. With 0.12.2 or later, a refused paste of a test into another test's version shows "A test can't go inside another test's version." in every case; 0.12.1 showed payload-puck's generic text for a direct paste. Migration impact: none. The development dependency update adds no host peer requirement.

- Fixed: the Puck sidebar uses the page you’re editing to tell you which versions need content, what is still unsaved, and when a saved draft is ready to publish. In payload-puck's built-in editor, saving or publishing refreshes that guidance. The Tests home cards name the versions that need content, and readiness adds language codes when language names are the same. Migration impact: none.

- Fixed: for block tests, saves and version restores always set the stored content slot of the Original and each variant from its version key and ignore any submitted slot. A draft or stopped block test submitted with a mismatched slot is now corrected automatically (previously refused with `slot-required`). Older tests with missing or mismatched slots can start when their pages are ready, and the next test write repairs storage. Running tests still refuse changes to locked settings. Migration impact: none.

- Fixed: if a test can no longer be deleted, the dialog explains how to archive it. The list or test page shows its current status when you close the dialog. If the check before deletion finds that someone already deleted the test, the dialog says so and the tests list removes the row when you close it. A bulk REST delete skips ineligible tests without reporting an error for each skipped test. Migration impact: see BREAKING for single-delete clients. No schema or configuration changes are needed.

### BREAKING

- Changed: the app requires the host's default PostgreSQL transaction to use `READ COMMITTED` or `READ UNCOMMITTED`, which PostgreSQL implements as `READ COMMITTED`. It refuses to start with other levels. Migration impact: set `transactionOptions.isolationLevel` to `'read committed'` in your Postgres adapter configuration or remove the isolation override if the database default is supported. Use a supported level for per-call host transactions that run a test transition, create or delete tests (including bulk delete), save, publish, restore, or delete pages or other content subject to placement guards, delete goals, or change a goal's short name or source. These operations need to see changes committed while they wait for locks. No schema migration is needed.

- Fixed: when a manager deletes a running, stopped, or decided test by ID, the REST API now returns HTTP `409` with `errors[].code` set to `invalid-status`. In rc.7 this returned `403`. Migration impact: update clients that handle the old status to handle this conflict and direct the manager to archive the test before deleting it. Keep `403` handling for permission failures. Local API callers can check the error's `status` and `code` for the same refusal. No schema or configuration changes are needed.

## [0.4.0-rc.7] - 2026-11-20

### plugin

- Added: managers can delete draft and archived tests from the test page or tests list. The confirmation checks the site right now across published placements and all served locales, counts each published page once across affected locales, lists version changes and routed page addresses, and counts pages the manager cannot open without revealing their details. Unreadable pages are explained after the list, and scanning stops when the request is aborted. Titles and paths use the selected admin content language, or the configured default when the language is absent or invalid. Paths come from the page path adapter; preview callbacks are not used. A persistent live region announces the check result; a stalled check times out after 15 seconds and still allows deletion. Archived Experiment blocks explain the available manual content steps instead of offering an unavailable action. The advisory route is `GET <apiRoute>/xp/experiments/:id/delete-impact` and requires manage access. Its response type, `DeleteImpactResult`, is exported from the package root. Migration impact: none.

- Added: the response types `PlacementStatusResult` and its nested `PageTestStatus` (`POST <apiRoute>/xp/placements/status`), and `PagesResult` (`GET <apiRoute>/xp/pages`), are exported from the package root. Migration impact: none.

- Changed: the plugin is tested against payload-puck 0.12.1. Migration impact: none; this updates the development dependency only and adds no host peer requirement.

- Changed: you can't drag or insert a test straight into another test's version. With payload-puck 0.12.1 or later, which adds block copy/paste, you can't paste a test or a container holding a test there. If a test gets inside a version another way (for example, inside a container that was dragged in), the editor shows a notice and the server checks it when publishing or starting either test. A fully hidden inner test shows a notice explaining that nothing is blocked now; showing it again makes the rule apply. Migration impact: a page that already has a test inside another test's version keeps working and can be edited and published while it stays published, even while a test is running. Newly adding such a placement, or publishing such a page again after unpublishing it, is refused until the inner test is moved out. Neither test can be started until then. For host developers, readiness (preflight) adds a `nested-tests` check and Start adds the `nested-tests` refusal code; their details include `outerSlug` and `innerSlug`, and `PlacementStatusResult.slugs` entries gain optional `discarded?: boolean` to identify a discarded winner; all are additive. Draft saves and autosave remain available. Fully hidden tests do not count for publishing or Start; paste still refuses them because they can be shown again later. No schema or configuration changes.

- Changed: `PreflightResult.placements[]` gained optional `locales`, `allLocales` and `slotCount` fields. On localized sites, rows are grouped by page, publication state and language set, with separate rows when languages differ in readiness, titles or links. Binding, Preview and Edit on page labels show Published or Draft and the affected languages. Controls in multi-row lists include their row label in the accessible name; single-row control names are unchanged. Version content lists each editor URL once, with the union of its publication states and languages (All languages when it covers every configured language). Matching readiness findings are grouped by page and affected languages, using the current admin content language's title when available, then the default language's; different findings stay separate. Admin preflight reads send the selected content locale for metadata only; the neutral Puck editor sends it when available in its editing URL, otherwise it sends none. These reads do not change the all-language scan or readiness: readiness uses the default-locale request, as Start does, so the label locale does not change host adapter calls, preview inputs or whole-page metadata reads; absent or invalid codes use the configured default. Every content language is still checked. Migration impact: on localized sites, hosts that count rows as placement occurrences must read `slotCount` instead; a grouped row can represent multiple occurrences. No schema or configuration changes are needed. On every site, including single-language sites, end-to-end tests selecting controls by exact accessible name must use the row label in multi-row lists: `Preview Original` becomes `Preview Original: Home`, and `Open the page` becomes `Open the page: Landing (Published)`. Single-row names are unchanged.

- Changed: `@payloadcms/translations` is a regular dependency installed with the plugin. Hosts do not need to add a dependency, change configuration or run a migration. Migration impact: none.

- Changed: Puck Experiment blocks whose `experiment` prop is a plain string are now treated as unbound by Start, guards and bindings. Migration impact: hosts with hand-built string data must rewrite it to `{ id, slug }` to retain running-test guard protection and have Start find placements. The plugin's editor never wrote strings and visitors were never served them; sites using only the editor are unaffected.

- Changed: plugin dropdowns now use a select-only combobox (a button with a listbox) in place of a native `<select>`. `aria-selected` marks the saved option; the keyboard-active option is a separate state. Hosts whose end-to-end tests use `selectOption` or read `select.value` must instead open the combobox and choose an option by role/name, and read the button text or the saved option's `aria-selected` state. Values, menus and unavailable options stay readable in light and dark themes, including narrow sidebars and modal drawers. Menus support keyboard navigation and long labels. The Puck configuration entry needs no additional stylesheet imports. Migration impact: update affected end-to-end tests; no schema or configuration changes.

- Changed: Experiment block version cards fit narrow sidebars with the name as the heading, Traffic beside it with a percent suffix, and compact Copy and Remove actions on one row. Original uses just the name and Traffic row; save feedback and the open-version marker remain visible. Leftover content uses the same compact cards and keeps its content actions together. Migration impact: none.

- Changed: Add variant and Split evenly appear together as matching secondary buttons. Migration impact: none.

- Changed: trying to edit locked version fields or use the unavailable Split evenly button brings the lock notice into view, announces the reason once per attempt burst, and highlights it for two seconds with reduced-motion support. Running, decided, archived, other lock reasons and permission notices use the same notice box. Locked holdouts have no empty action row. Migration impact: none.

- Fixed: first publishing a localized page from another language checks and records its stored test blocks; single-language sites were unaffected. Migration impact: none; localized sites need no schema or configuration changes.

- Fixed: Start and Decide find test blocks in every content language; single-language sites were unaffected. Migration impact: none; localized sites need no schema or configuration changes.

- Fixed: page guards protect localized published block placements across languages; single-language sites were unaffected. Migration impact: none; localized sites need no schema or configuration changes.

- Fixed: host editor callbacks receive per-language documents when checking localized placements; single-language sites were unaffected. Migration impact: none; localized sites need no schema or configuration changes.

- Fixed: whole-page tests protect localized slug paths against renaming and unpublishing; single-language sites were unaffected. Migration impact: none; localized sites need no schema or configuration changes.

- Fixed: archived blocks offer Unwrap when Original is already served, including an empty winning variant, and explain that Unwrap keeps the content visitors see; editor-side checks now treat a slot as bound to a test exactly when visitors are served it. Migration impact: none.

- Fixed: version cards open through an accessible marker button or a click on the card background. Focusing or editing fields keeps the current canvas and Outline version open. Migration impact: none.

- Fixed: version field errors use the full card width and identify the affected input. Saved feedback has reserved space so saving does not change the card height. Numeric inputs align with the writing direction. Migration impact: none.

- Fixed: the sidebar Test heading leaves space between the test name and status, wraps long names, and gives notice boxes compact padding and readable wrapping. Migration impact: none.

- Fixed: locked version fields look read-only and remain focusable instead of appearing editable in rc.6. Migration impact: none.

- Fixed: disconnecting a client no longer cancels placement checks during page saves or transitions. Read-only delete-impact scans still stop when their request is canceled. Migration impact: none.

## [0.4.0-rc.6] - 2026-11-18

### plugin

- Fixed: A version edit that finishes after someone else changed the test now says so, instead of showing an outdated lock message, and saves nothing. Migration impact: none.

- Fixed: retrying Remove after a version disappears explains that the test changed and leaves traffic unchanged. Traffic, Add variant and Add for leftover content also explain when the test changed and save nothing. Split and Add errors clear when the test status changes; Add errors also clear when the test reaches the version limit. Migration impact: none.

- Fixed: errors when saving version changes remain visible when a test starts elsewhere. Remove errors appear once in the open dialog, even if the version has disappeared, and clear when it closes. Switching tests hides the previous test’s errors immediately. Migration impact: none.

- Fixed: a refused Traffic value stays visible with its error; Escape cancels a pending name change before its save starts. Generated test names are capped at 200 characters. Use a different test is available when a test fails to load. New test and Add goal use styled dropdowns, and unavailable controls have consistent disabled styling. Migration impact: none.

- Fixed: shared dropdown widths keep their chevrons aligned with the control. Saving Traffic keeps versions removed by someone else from reappearing; successful splits clear Traffic errors, and errors when saving version changes clear when their control closes, disappears or changes tests. Migration impact: none.

- Added: fully hidden Puck Experiment blocks and blocks inside other hidden blocks no longer count as places a test appears. Hiding the last published place of a running test is refused. Editor notices explain hiding on all screens or only certain screen sizes; hiding on only some screen sizes still counts visitors. Visitors do not see fully hidden blocks or count as having seen them. This change applies only to Puck. Migration impact: none.

- Fixed: a deleted test can be repaired with Set up test while retaining the block’s content. Stopped tests offer Start a new round. Migration impact: none.

- Fixed: version names stay consistent across tabs, sidebar controls and block guidance, including a renamed first version. New first versions default to Original. Migration impact: none.

- Fixed: What counts as a win uses a styled Goal dropdown and one optional list with one role per other goal: Don’t track, Watch, or Must not get worse. Choosing the main goal clears its other role. The admin page and editor drawer show the same form. Migration impact: none.

- Fixed: the Outline follows the open version tab for Experiment blocks with or without a test, including leftover content. During a drag, the Outline waits until the drag ends before following a newly opened version tab. If the Outline cannot safely show just the open version, it shows all versions so content stays reachable. Migration impact: none.

- Fixed: Experiment blocks with no test offer one-click Set up test, creating a named draft from versions that have content, attaching it to the block and opening Configure test. The sidebar also offers Use an existing test. Loading or inserting a block never creates a test. Migration impact: none.

- Fixed: the sidebar shows Test, per-version controls and collapsed More groups. Names show save feedback when you leave the field or press Enter; Escape cancels the edit, and version headers and tabs stay in step. Use a different test lets you create or choose another test. Stop or delete the block to stop testing; rules about where a test can appear are unchanged. Migration impact: none.

- Fixed: Experiment block headers show the test name, status, notices and plain version tabs. Version and test controls live in the sidebar. Migration impact: none.

## [0.4.0-rc.5] - 2026-11-14

### plugin

- Fixed: editor placement notices and setup blockers respect test status, preserve blockers on other pages, and recognize custom editor URLs. Shared placement refreshes retain settled values, deduplicate reads and throttle focus refreshes. Confirmations explain settled blockers and read failures, showing no pending-check copy; Advanced includes its blocking sentence. Running tests permit deleting leftover page content while retaining the last-placement removal guard.
  Migration impact: none.

- Fixed: unsaved-page guidance explains saving and publishing before Start, then clears after an in-place save or publish. Visible notices check placements about every four seconds through one shared editor timer. Temporary read failures, including a placements-failed readiness detail, recover automatically after 4, 8 and 16 seconds, then every 30 seconds while the tab is visible. Readiness answers retain their own guidance; missing tests or pages, expired sessions, access refusals, invalid requests (400) and unavailable features (501) have no Retry or automatic polling; conflicts (409) and rate limits (429) use the temporary-failure backoff. Pending refreshes preserve the settled display and prevent Start, including in page creation and results. Checks stop when the notice clears, the tab is hidden or the notice unmounts.
  Migration impact: none.

- Fixed: signed-out (401) reads now show “Your session has expired. Sign in again.” in the editor and on the admin page. In rc.4 the editor showed the no-access sentence and the admin page showed a load failure with Try again. A failed test read in the editor now offers Retry; other access behaviour is unchanged from rc.4.
  Migration impact: none.

- Fixed: when the first readiness check fails (5xx, 400 or 501), the admin test page opens and shows the failure on the readiness line. In rc.4 the whole page showed “Couldn't load this test.” with Try again.
  Migration impact: none.

- Added: selecting an Experiment block shows Test, Versions and Actions in the sidebar, sharing the block controls and state. Draft Start and running Stop use the drawer transitions; Decide stays in the drawer. No host wiring or migration is needed.

- Fixed: every version tab has a visible Options menu. Remove version confirms how many blocks it deletes from this page and explains shared-test impact. Existing draft/stopped manager access is preserved.
  Migration impact: none.

- Fixed: editor actions explain empty Original content, a missing test name, unavailable audience choices, in-progress version writes and placement checks, and loading/failed test reads. Retry now reloads a failed test read. Setup validation and readiness failures keep a visible reason above Start; refused transitions in the sidebar and readiness bar release their saving state and immediately check readiness again, with a 15-second timeout on readiness reads and Start guarded against stale readiness. Readiness alone determines Start blockers. Start and Restart refusal alerts clear only when a readiness answer without a temporary read failure displays a blocker on that surface, on another transition attempt, a test status change or unmount; ready answers and failed checks, including a placements-failed answer followed by a ready retry, retain the alert. Other transition refusals remain visible through readiness polls until another attempt, dialog close or test status change. The sidebar shows this page’s placement notice together with remaining named blockers, using the footer’s three-item list and remaining count; failed placement discovery never masquerades as an unsaved page. Whole-page click-goal warnings name pages rather than a block.
  Migration impact: none.

- Fixed: the Puck Outline follows the open version in a bound Experiment block, including empty versions and leftover content. For blocks with no test, populated versions and the open empty version remain visible. Hidden rows cannot receive drops. Unexpected Outline markup reveals all versions so content stays reachable; version switches wait until a drag ends. Version guidance remains in the block and sidebar.
  Migration impact: none.

- Fixed: tests created from a block retain its populated versions and labels with an even split. Every version with page content keeps its tab, even while test version details are unavailable. Content outside an existing test has a marked tab, with draft-only Add to the test and confirmed Delete its content actions.
  Migration impact: none.

- Fixed: setup blockers have danger marks, card borders and error lines; completed steps have success checks. The footer lists what must change before Start, and outside click goals appear once as named warnings.
  Migration impact: none.

## [0.4.0-rc.4] - 2026-11-13

### plugin

- Fixed: page editors without test access see a calm access line, page-owned version tabs and removal confirmation, with a read-only Test field. Permission-dependent actions stay hidden until access is known, and the sidebar waits quietly for its list read. Unbound blocks name access to tests generally; bound 404 reads preserve page-owned tabs with a calm unavailable sentence. Results-only readers see a results-access sentence and can open Configure as a results reader; a missing test always shows unavailable with no Configure. Unbound results-only readers see that they cannot set up tests. Failed editor-controls reads on bound and unbound blocks show a quiet recovery line and Retry. Management actions are hidden. Detach permits denied or missing status reads and leaves the final placement check to the page save; network/server failures remain retryable.
  Migration impact: none.

- Fixed: publish, version restore that writes the main row (including restoring a draft as unpublished), unpublish, trash and delete protect a running block test's last published placement. All earlier page and live-publish transaction guards remain. Saves and registered-page deletes reuse existing experiment discovery; only deletes outside page registrations use indexed slug discovery. Removal is allowed if a published copy remains in any language of any document, unlike Start, which requires a placement in the starting request's language. The search reads all languages once per collection. Restored content clears only matching claims. Bulk changes that remove every published copy deterministically refuse every removing page; changes leaving a copy outside the change allow all removals. A page failing for another reason gets conservative guidance to stop the test or change the pages one at a time, without a retry promise. Nested writes that roll back their own guarded request end only their own frame; per-document bulk rollback and commit retain the selection until the bulk operation ends. Later writes use their own operation identity. The entry hook is put first at init; a preceding hook added later retains ordinary draft/autosave policy and falls back to per-page claims for bulk selection. Version restores with broken entry order are checked conservatively as main-row writes, including when a preceding hook replaces the request inside a parent draft save. The persistent restore marker can conservatively refuse later draft saves sharing that context. Bulk transaction completion detaches shared operation tracking, so an operation-level failure cannot leave a live async scope; the exact request retains selection and policy for later documents. Stale unscoped restores cannot consume another operation’s rollback cleanup.
  Migration impact: no schema migration. Experiment-registered collections with effective `versions.drafts.localizeStatus` (localization and `experimental.localizeStatus` also enabled) are now refused at init; use a shared publication status. Page-only registrations also require this because their unpublish/restore guards read scalar status. Running last-placement removals require transactions; draft/stopped removals without transactions retain their earlier behaviour and cannot serialize with concurrent Start. The earlier refusal to publish a running/decided block without a transaction still applies. A failed later validation/hook can conservatively refuse another page in the same bulk change; changing pages one at a time applies the usual last-copy rule.

- Added: Configure test in the Puck canvas and sidebar opens shared setup and results in a right drawer with zero host wiring. The private, uncached `/xp/editor-surface` endpoint returns the requesting user's admin surface configuration. Version labels summarize canvas versions; shares remain editable. Saves and transitions refresh bound blocks without reloading the page.
  Migration impact: none.
- Fixed: test block headers can initiate dragging, non-interactive chrome selects once, controls stay isolated, and running-test detach checks fresh placements before offering and confirming removal.
  Migration impact: none.

## [0.4.0-rc.3] - 2026-11-07

### plugin

- Fixed: Puck publish refusals name the invalid click goal and its block in the Save Failed dialog, while preserving Payload's field-level errors.
  Migration impact: none.
- Fixed: Advanced on the goal form and the test page now opens in the same update as the error that needs it.
  Migration impact: none.
- Fixed: A duplicate short name on a non-click goal now points to the Short name field, not to Advanced.
  Migration impact: none.
- Changed: README rewritten for the people who install and use it; full reference kept in REFERENCE.md until the docs site.
  Migration impact: none.

## [0.4.0-rc.2] - 2026-11-07

### plugin

- Changed: choosing a page in the new-test wizard and in a test's Versions now uses one searchable field that shows the chosen page.
  Migration impact: none.
- Changed: Tests and Goals appear as a regular "Tests" nav group, the first named group, visible to managers only. The nav highlights on the Tests home and Goals page; on deeper test pages the surface breadcrumbs show where you are.
  Import-map keys changed: added `@delmaredigital/payload-experiments/admin/rsc#TestsCollectionListView`, `@delmaredigital/payload-experiments/admin/rsc#GoalsCollectionListView`, `@delmaredigital/payload-experiments/admin/rsc#GoalEditRedirect`; no longer referenced: `@delmaredigital/payload-experiments/admin/rsc#CollectionListRedirect`, `@delmaredigital/payload-experiments/admin/rsc#TestsNavLinkServer`, `@delmaredigital/payload-experiments/admin/client#TestsNavLink`, `@delmaredigital/payload-experiments/admin/client#TestsDashboardCards`. Hosts must regenerate their import map; without regeneration, Payload falls back to its raw `DefaultListView` table at both collection URLs, and `/collections/xp-metrics/create` and `/collections/xp-metrics/<id>` show Payload's raw Goal form. This release kept the old exports available for stale import maps.
  Migration impact: none; regenerate the import map; generated types reorder only. Host `migrate:create` diffs by name, so this collection-order change is a no-op.
- Fixed: Copy the Original, and other version changes in the block panel, failed when a version or any block on the page held an empty list.
  Migration impact: none.
- Changed: Unwrap follows the test's status, with draft deletion, stopped-test confirmation, and specific error text when a change fails.
  Migration impact: none.
- Fixed: click-goal field layout in the admin and contrast in the page editor's field sidebar when the admin is in dark mode. Sidebar styling keys off Puck's field-panel class, checked by a test against the installed Puck.
  Migration impact: none.
- Fixed: Publishing a Puck page whose components name a click goal that does not exist is now refused, with the component's location and "No click goal has this name yet. Create it with "+ New click goal"." Draft saves are still allowed, matching Payload block fields. The check runs for managers (`access.manage`); a malformed goal name is refused for everyone. On a Puck collection without drafts every save is checked.
  Migration impact: none in code. A page that already names an undefined click goal cannot be published by a manager until the goal is created or the name is removed.
- Fixed: Start and Decide on a stopped block test whose Experiment block was removed from its page are refused with "The block for this test was removed from its page, so it can't start again. Its results are kept. To test the block again, start a new test from the page." (new refusal code `placement-removed`). Archive still works.
  Migration impact: none. Hosts that switch over refusal codes gain `placement-removed`.
- Fixed: REST errors from the tests collection keep their refusal `code` for every refusal, not only `stale-edit`, so the admin shows the specific message (for example deleting a test that is no longer a draft, `invalid-status`, 409).
  Migration impact: none.
- Corrected (0.4.0-rc.1 entry): `admin.editorUrl` now receives a required `editor` argument (`'puck' | 'blocks' | 'page'`) as well as `doc`. A host that types its own `editorUrl` function, or calls it in tests, must accept or pass `editor`. The rc.1 entry said "Migration impact: none"; that was wrong.
  Migration impact: TypeScript hosts update the `editorUrl` signature and any direct callers; runtime behaviour is unchanged.

## [0.4.0-rc.1] - 2026-11-05

### plugin

- Changed: `TestsSurfaceProps` accepts optional `collectionTitles`, `userId` and `userCollection` so plugin pages no longer depend on Payload UI. Migration impact: none; the root view fills these props.
- Added: the Goals page creates click goals with "A click on the page", with their short name under Advanced. Migration impact: none.
- Added: goal pickers group defined goals found on the test's page under "On this test's page", with a note explaining that linked-document and code goals are not listed. Migration impact: none.
- Added: `xpGoalField()` has a manager picker with inline "+ New click goal" creation and a warning for undefined keys. Migration impact: new importMap component key (`XpGoalField`). Run `payload generate:importmap`.
- Added: `xpGoalPuckEditorField()` from `/puck/editor` provides the click-goal picker and inline creation for the Puck sidebar. Migration impact: use it in editor configs, with `xpGoalPuckField()` from `/puck` in render configs; no database change.
- Added: each results round with a click primary goal explains that clicks show interest and suggests adding the desired outcome as another goal. Migration impact: none.
- Added: manager-only `GET /xp/pages` accepts an optional `path` query to resolve a page's title and document link. Migration impact: none.
- Added: readiness, add-goal warnings and results name and link page and block placements when they can be resolved. Migration impact: none.
- Changed: `PhaseSummary.metrics[]` gains optional `clickGoal: true`, derived from the round's frozen goal definition. Migration impact: readers may adopt the optional marker; no database change.
- Added: `experimentsPuck()` and `experimentsPuckEditor()` bundle the test block, its sidebar category and the outline plugin into one object per side for payload-puck 0.10.3's `integrations`; the separate pieces stay exported. Migration impact: none; hosts opt in by passing the objects to `integrations`.
- Added: click goals (`click:<short-name>`), delegated client click beacons, defined-key validation and published-content fairness checks at Start, add-goal and results runs. Click goals may be primary or guardrail goals. Migration impact: no plugin database change; render `data-xp-goal` on the host's interactive elements when adopting click goals.
- Added: `xpGoalField()` from the package root and `xpGoalPuckField()` from `/puck` mark interactive content with click-goal keys. Migration impact: hosts adopting the Payload field add one nullable text column per table using `xpGoal`, including version tables, with `payload migrate:create`; the Puck prop adds no column.
- Added: `AddMetricWarning`, `AddMetricResult` and `ClickKeysResult` types from the package root, and manager-only `GET /xp/experiments/:id/click-keys`. Migration impact: no database change; hosts may adopt the typed response and key discovery endpoint.
- Changed: `/client` assignments support optional `clickGoalsArmed`, supplied by `toClientAssignments` from `/rsc`. Migration impact: no database change; hosts constructing client assignments may adopt the optional field.
- Changed: `onInit` refuses host `metricSources` ids starting with the reserved `click:` prefix. Migration impact: rename any registered source using that prefix before upgrading.
- Changed: `ReadinessCode` and `RefusalCode` gain `goal-in-some-versions` and `placement-unchecked`. Migration impact: update exhaustive switches and records over these unions; no database change.
- Changed: `Snapshot` gains optional `goalFairnessNotice`, and `PreflightResult` gains optional `goalNotes`. Migration impact: readers may display the notices; no database change.
- Changed: add-metric responses always include `warnings` (`goal-in-some-versions`, `goal-added-mid-test` and `placement-unchecked`); the add-goal dialog displays them, and asymmetric guardrail click goals are refused with `goal-in-some-versions`. Migration impact: handle warnings and the new refusal when calling add-metric; no database change.
- Changed: the Goals "Measured by" list (`serializeMetricSources`) offers "A click on the page". Migration impact: no database change; hosts can adopt click goals without registering a metric source.
- Changed: publishing with an undefined `xpGoal` key is refused by field validation, as are draft saves when the collection validates drafts (`versions.drafts.validate`). Migration impact: define the click goal before publishing content that uses its key (or saving a validated draft); no plugin database change.
- Changed: clicks before a goal was added mid-test are excluded from that goal's results for every version. Migration impact: no database change; historical clicks before the add do not contribute to the newly added goal.
- Added: an "A whole page" test card that walks through choosing the Original and a page for each version, a page picker on whole-page tests, and step-by-step copy instructions (or the host's `copyHint`). Migration impact: none.
- Added: "A block on a page" lists pages edited with a `blocks` field too. Migration impact: none.
- Added: "Test a block on this page" for `blocks` collections, and the Experiment block's status line, version labels, "Copy the Original into this version", version sync, and Unwrap. Migration impact: no database columns; new importMap component keys (`TestBlockField`, `BlockStatusField`, `BlockSlotRowLabel`, `CopyOriginalField`). Run `payload generate:importmap`.
- Added: Experiment blocks for registered Payload blocks fields, with Original/version rendering, viewport groups, draft wrapping and winner replacement in published content and drafts. Migration impact: hosts adopting `createExperimentBlock` add the Experiment block and slots tables, their version tables, and the live/version `slot` enum types (`enum_<coll>_blocks_<slug>_slots_slot` and its `_v` counterpart) with `payload migrate:create`.
- Added: the package root exports `createExperimentBlock`, and `/blocks` exports `controlOnlyBlocks`, `segmentExperimentBlocks` and `EXPERIMENT_BLOCK_SLUG` for host blocks fields. Migration impact: import `createExperimentBlock` from the package root and the helpers from `/blocks`; no additional database change.
- Added: `resolveExperimentBlocks` from `/rsc` resolves versions and rendered exposures for host block rendering. Migration impact: wire the resolver into the host renderer; no database change.
- Added: `ExperimentGroup` from `/client` provides viewport exposure groups. Migration impact: wrap resolved viewport groups in the host renderer; no database change.
- Added: manager-only `POST /xp/blocks/wrap` wraps a block in the latest draft, respects document locks and caps requests at 16 KiB. Migration impact: none.
- Added: form-state helpers `wrapExperimentBlock`, `syncExperimentSlots`, `copyOriginalIntoVersion`, `unwrapExperimentBlock` and `findRegisteredBlocksField` from `/admin/client`. Copy helpers take field config to refresh only array and blocks row ids. Migration impact: pass the registered field and global block config when adopting the helpers; no database change.
- Changed: `onInit` refuses registered blocks fields without the Experiment block or nested in a named group, array or tab. Migration impact: register a top-level blocks field through rows, collapsibles or unnamed tabs, and add the Experiment block before booting.
- Changed: Start refuses `placement-unpublished` for Experiment blocks and Puck slots found only on drafts; `empty-slot` checks published rows only. Migration impact: publish placement pages before starting existing Puck tests; no database change.
- Changed: saves on every registered `pages`, `blocks` and `puck` collection take a guard read and locks, and can refuse `page-busy` or `interacting-tests`. Migration impact: retry busy saves and finish interacting tests before publishing; no database change.
- Changed: deciding a stopped page test refuses `page-target-unpublished` for an unpublished Original or winner page; losing variants do not block the decision, and lookup errors propagate. Migration impact: publish routed pages before deciding; no database change.
- Added: frozen placement documents and guards against whole-page tests interacting with block or Puck tests, including bounded, retryable saves. The placement guard is installed on every `pages`, `blocks` and `puck` collection. Migration impact: nullable `xp_phases.placement_docs`; run `payload migrate:create` and `payload generate:importmap` (still required by the status field above).
- Changed: results health preserves page and goal checks together, including `placement-unchecked` rows with placement identifiers when content cannot be read. `Snapshot.health` and `SummaryResponse.health` are unions; TypeScript readers of `.path` must narrow the health row first. Migration impact: no database change; update affected TypeScript readers.
- Added: whole-page content checks and copying guidance per page collection, `admin.descriptions.page`, and page collection selection on tests. Identical versions warn; versions at the same address are refused. Migration impact: nullable `xp_experiments.page_collection` and `_xp_experiments_v.version_page_collection`; run `payload migrate:create`.
- Added: manager-only page browsing and page/test status endpoints, preserving published addresses while drafts are edited. Page registrations get a sidebar status field; page and blocks registrations get composed content-change auditing. Migration impact: hosts with `pages` run `payload generate:importmap`; auditing adds no columns.
- Added: `pageKindSeoContract` from `/rsc` to test host metadata and sitemap wiring. Migration impact: none.
- Added: permanent retirement of deleted test short names; new tests choose an unused suffix. Migration impact: nullable `xp_state.retired_slugs`; run `payload migrate:create`.
- Changed: legacy page tests resolve one collection from the Original (or the sole registration), then use it for every version. Migration impact: none; register `pageCollection` explicitly when several collections share an address.
- Changed: Puck consumers share the document-editor `appliesTo` rule, and `admin.editorUrl` receives `editor` and `doc`. Migration impact: none. (see 0.4.0-rc.2: corrected)

### BREAKING

- `onInit` refuses a registered blocks field that lacks the Experiment block or sits inside a named group, array or tab, and refuses host `metricSources` ids starting with the reserved `click:` prefix. Fix the registration, or rename the source, before booting.
- Saves on every registered `pages`, `blocks` and `puck` collection take a guard read and advisory locks, and can be refused `page-busy` (retry) or `interacting-tests` (finish the other test first).
- Start refuses `placement-unpublished` for Experiment blocks and Puck slots found only on drafts, so an existing Puck test whose slot is only on a draft can't start until its page is published.
- Deciding a stopped page test refuses an unpublished Original or winner page (`page-target-unpublished`).
- TypeScript: `Snapshot.health` and `SummaryResponse.health` are unions (narrow before reading `.path`); `ReadinessCode` and `RefusalCode` gain `goal-in-some-versions` and `placement-unchecked` (exhaustive switches add them); add-metric responses always carry `warnings`.
- Migration impact: four nullable plugin columns, no backfill: `xp_experiments.page_collection` and its version counterpart `_xp_experiments_v.version_page_collection`, `xp_phases.placement_docs` and `xp_state.retired_slugs`; run `payload migrate:create`. Hosts adopting `createExperimentBlock` also add, per blocks field, the Experiment block and slots tables, their `_v` version tables and the live/version `slot` enum types; hosts adopting `xpGoalField()` add one nullable text column per table using it, version tables included (`xpGoalPuckField()` adds none). Run `payload generate:importmap` for the new component keys `PlacementStatus`, `TestBlockField`, `BlockStatusField`, `BlockSlotRowLabel`, `CopyOriginalField` and `XpGoalField` (all `@delmaredigital/payload-experiments/admin/client`).

## [0.3.0-rc.4] - 2026-11-04

### plugin

- Changed: the accent contrast grid tests are restructured to finish within CI's time limit; no runtime change. Migration impact: none.

## [0.3.0-rc.3] - 2026-11-04

### plugin

- Fixed: the Tests group in the admin nav remembers being collapsed. A host nav group must not also be called "Tests" (it would share the group's state). The nav slot moves to `/admin/rsc#TestsNavLinkServer`; regenerate the import map (it adds `/admin/rsc#TestsNavLinkServer`; until then the Tests nav group does not appear). The old `/admin/client#TestsNavLink` export remains available.
- Fixed: with a custom `theme.accent`, buttons always show a visible hover and pressed state, including accents right at the contrast limit; in dark mode such accents darken on hover so the step stays visible.
- Added: `@delmaredigital/payload-experiments/admin/theme.css` and `/admin/ui.css` stylesheet exports, for hosts that run Puck outside Payload's admin; such a page also loads Payload's admin styles and sets `data-theme` (see the README). Inside the admin nothing changes.
- Fixed: the block's test picker in the Puck sidebar renders inside its own field root, styled by the plugin's admin styles.
- Added: the ExperimentsPageCollection type names one entry of the pages option. Migration impact: none.
- Changed: page lookups at start stop at the first collection that has the page published, and run per version in parallel. Migration impact: none.
- Fixed: the Tests home, goal and layer lists, the block's test picker and new-test names read every page, so sites with many tests no longer lose items past the first 100–200 or fail to create a test with a common name.
- Changed: CI workflows pin every action to a commit and give each job only the permissions it needs; only the publish job can request an npm OIDC token. Migration impact: none.

## [0.3.0-rc.2] - 2026-11-04

### plugin

- Fixed: starting a whole-page test and deleting, renaming or unpublishing one of its pages at the same moment can no longer leave the test running on a page that's gone: one waits for the other, and the later one is refused. A page whose test address was saved with a trailing slash is protected too. Migration impact: none.
- Added: the Experiment block in the Puck editor is a test builder: add up to three variants, rename, copy the Original into a version, remove a version, and set the traffic split, while the test is a draft or stopped; a running test shows people per version and the current leader.
- Fixed: publishing a page through the API or "Make it the content" no longer adds a false "content changed" marker to the results chart when only linked images or documents were expanded, including collections without drafts. Migration impact: none.
- Fixed: a whole-page test can't start while another running or decided test uses one of its pages, so visitors are never counted for a page they didn't see. Deciding a stopped whole-page test is refused the same way if another test has since started on its pages. A page an archived test still sends to its winner counts as in use until you release its pages or discard its result. Migration impact: none; hosts switching exhaustively on ReadinessCode add 'page-in-use'.
- Fixed: when someone else changed a test while you were editing it, the message is always the admin's own wording.
- Added: `experimentOutlinePlugin()` (from `/puck/editor`) hides a block's empty version slots that its test doesn't use from the Puck outline; a slot with content that isn't part of the test stays visible with a warning. Add it to your Puck plugins.
- Fixed: while a whole-page test is live, the Original's URL keeps a canonical to itself even when a visitor is served a version page there, so search engines never treat the Original as a copy of a noindexed version. Hosts merge `experimentMetadata` after their own metadata so its canonical wins. Migration impact: none.
- Fixed: after a whole-page test is archived, trying to delete, rename or unpublish the Original page now says its address shows the winner, instead of calling the Original the winner. Migration impact: none.
- Fixed: Preview opens its new tab in Safari and other browsers that block pop-ups opened after a delay; a refused preview shows plain-language copy instead of the server's message.
- Added: `admin.previewUrl` may be async and receives the placement's title, published state and slug; returning null hides preview for that placement, and the admin never shows "Preview isn't set up". The old `({ collection, id }) => string` form still works, and several slots on one page version share one lookup. Migration impact: none.
- Fixed: an event recorded in a visitor's own browser is always credited to that visitor when they saw the test, even if their link to a signed-in account can't be used. Migration impact: none.
- Changed: the Experiment block in the Puck editor uses the new layout: name and status, a tab per version, and clear actions.
- Added: `createExperimentSlotEditor` / `createExperimentSlot` take the host's admin and API routes (and accent); hosts on non-default routes switch to them.

## [0.3.0-rc.1] - 2026-11-03

### plugin

- Added: a manager can dismiss one failed entry in the "Make it the content" report (for a page deleted or copied by hand), so the test can be archived with its result. In the admin, each page that couldn't be updated has Dismiss (and Undo), Finish archiving appears once every page is updated or dismissed, and a test that archives itself says so. `POST /xp/experiments/:id/content-report/dismiss` dismisses an entry; `POST /xp/experiments/:id/content-report/restore` undoes a dismissal so the entry can be retried; `contentDone(report)` (exported from the package root) returns true when every entry is ok or dismissed (a present but empty report, as for page tests, is done; an absent report is not). Dismiss and restore refuse with `not-decided`, `entry-not-found`, `entry-ok`, `entry-dismissed` or `entry-not-dismissed` (new `RefusalCode` members; hosts switching exhaustively add them). Migration impact: none.
- Fixed: a registration from someone else's browser no longer receives credit for the account owner's later activity. The identity conflict share now counts only users whose credited events span arms, so it can read lower than in 0.2.x. Migration impact: see BREAKING.
- Changed: the Goals pages use the new layout; deleting a goal now asks for confirmation; choosing "Use this goal" from a test makes it that test's main goal.
- Fixed: a decided test's results show the numbers recorded at the decision everywhere on the page; results tables scroll sideways on narrow screens with a visible edge.
- Added: the results endpoint includes the test's name, kind and status (`experiment`), so people who can read results but not tests see the real title. Migration impact: none.
- Fixed: a block test can't be given a page-path targeting rule, or started with one; it runs wherever the block is placed. Migration impact: none; hosts switching exhaustively on ReadinessCode add 'block-path-rule'.
- Changed: the results page leads with the verdict and three key numbers, shows each outcome as a clear table ("Rate" or "Average"), and keeps the confidence chart under Details.
- Fixed: when something a test refers to was removed, the admin says what is missing (a goal or a round) instead of saying the test no longer exists.
- Fixed: a goal can't be deleted or have its short name or measurement changed while another save or Start is adding it to a test at the same moment. Migration impact: none.
- Fixed: Make it the content now works on collections with hidden or restricted fields: it publishes from the live page, so draft edits never leak into the published version. Localized collections are refused with a clear message and flagged before Decide (not supported yet). Migration impact: none.
- Added: `ContentReportReason` now includes `'localized'` (exported from `/` and `/rsc`), and `ReadinessCode` includes `'make-content-unsupported'`. Migration impact: none; hosts switching exhaustively on these unions add the new member.
- Changed: test page sections use the new controls: a versions grid with a traffic split bar, rule cards for who takes part, and plain-language advanced settings.
- Changed: the test page has a step list, numbered sections and a readiness bar with Start at the bottom.
- Fixed: the retention sweep logs its "made no progress" warning whenever the results budget ends before it deletes anything, including between statements. Migration impact: none.
- Changed: the Tests home shows tests as compact rows grouped by what needs doing, with a health label and one-line status for each; draft tests name the next step to finish setting them up.
- Fixed: a test's round records the sequential tuning value it started with (5,000 when left on Automatic), and a rollout round keeps the test round's value, so results never change if the default changes later. Migration impact: none.
- Added: the tests summary includes each draft or stopped test's next readiness step (`next: { code, detail? }`, ids only), so the home list can say what to do next. Migration impact: none.
- Added: `compileManifest` and its input/output types are exported from `/rsc`, so host tests can build a manifest without importing from `dist/` (a test helper: pass the same `attributeKeys` as the plugin options; its input shape may change in a pre-1.0 minor). Migration impact: none.
- Fixed: when the analysis of a test fails, the server log now names the reason (a fixed code and message) instead of only the error type. Migration impact: none.
- Fixed: a goal used by a test can't be deleted, and its short name and what it measures can't change, through any route (not only the Goals page). Migration impact: none.
- Changed: an unknown `pages.collections` slug now throws `Unknown experiments page collection` during plugin setup. Register host page collections before this plugin. Migration impact: no database migration; hosts with collections added by later plugins must reorder those plugins.
- Fixed: whole-page protection includes trash and version restores, with status-specific instructions; unchanged page health no longer creates repeated frozen snapshots, and page health reaches the Tests home. Decided tests check only the winner's and the Original's pages. Migration impact: none.
- Fixed: pages in a whole-page test can't be deleted, renamed or unpublished while the test runs or while its result stands; the editor is told which test to stop or discard. Migration impact: none.
- Added: a test whose version page stops resolving shows "Needs attention" after the next results run.
- Added: optional `theme.accent` plugin option with derived light/dark fills, accessible accent text and focus rings, and foreground contrast validation.
- Changed: admin design tokens and shared interface components for the 0.3.0 screens; Running and Ready use fixed green status colours, and the Puck editor stylesheet is generated from the same tokens.
- Fixed: the Original's page is never marked noindex during or after a whole-page test; version pages reached at their own URL are noindex with a canonical to the Original while running or decided. Archived paths keep their canonical to the winner. `experimentMetadata` now reads the signed request context via `headers()`: call it only from a dynamic `generateMetadata`, never inside `'use cache'`.
- Fixed: a whole-page test cannot start while a version page is unpublished (hosts that set the new `pages` option).
- Added: optional `pages` option (`pathOf`, `findByPath`) so the plugin can check version pages; see the README option table. Page protection hooks are not included. Migration impact: none.
- Fixed: readiness checks no longer show raw error text from the site's code.
- Fixed: results and make-content reports no longer store or show raw error text; they carry a reason code shown as plain copy, and the details go to the server log. Migration impact: none.
- Added: an archived whole-page test's results offer "Release pages", which lets every address show its own page again; the result stays recorded.
- Added: Release pages on archived whole-page tests removes their archived routing and page protection, and records who released them and when. Migration impact: four nullable columns: decision_pages_released_at and decision_pages_released_by on xp_experiments, and version_decision_pages_released_at and version_decision_pages_released_by on _xp_experiments_v; run payload migrate:create.

### BREAKING

- `linkIdentity` requires `verified: boolean` and returns `'linked' | 'verified' | 'skipped' | 'failed'`. Pass `true` only from a request that proves account ownership in this browser; registration and session refreshes do not prove ownership.
- Migration impact: one nullable column `verified_at` and one index on `user_id` in `xp_identities`; run `payload migrate:create` along with the release-pages columns above. Existing rows become unverified, which only narrows crediting. Optional backfill to keep old behaviour for old rows: `UPDATE xp_identities SET verified_at = linked_at WHERE verified_at IS NULL;`.

## [0.2.0-rc.7] - 2026-11-03

### plugin

- Fixed: the test page refuses to overwrite someone else's newer changes; it shows "Someone else changed this test. Reload to see their changes." with a Reload button.
- Added: edits to a test made from two places at once no longer overwrite each other: a save based on an outdated copy is refused with "Someone else changed this test. Reload to see their changes." (clients opt in with the `x-xp-if-updated-at` header; its name is exported as `XP_IF_UPDATED_AT_HEADER` from `@delmaredigital/payload-experiments/admin/client`).
- Fixed: while a test is collecting data, results say which group is smallest and which has the fewest conversions, and how many each still needs, instead of counts that read as totals.
- Fixed: after Recompute, the results page's status line shows the updated number of people.
- Fixed: plugin logs no longer include error messages or database details; they carry the error name, code and stack frames. Migration impact: none.

## [0.2.0-rc.6] - 2026-11-03

### plugin

- Fixed: the Puck outline names an Experiment block's versions (Original, Variant A, Variant B, Variant C) and lists the Original first.
- Fixed: "Set up the test" and "View results" in the Puck editor open in a new tab, so the editor keeps unsaved changes and hosts that deny framing no longer break the canvas.
- Fixed: newly started tests can show collecting results before anyone has seen a version; analysis failures report “Results could not be computed; this has been logged.” instead of “Try again”. Migration impact: none.
- Added: the public `/rsc` `runResults` summary includes a `failed` count for non-budget errors, including scheduling and retention-sweep failures.

## [0.2.0-rc.5] - 2026-11-03

### plugin

- Changed: the sidebar shows a Tests group (All tests, Goals) to users who can manage tests; the dashboard shows All tests and Goals cards to users who can manage tests. Hosts must run `payload generate:importmap` after upgrading to register the new dashboard component.
- Every plugin collection and global now states `versions` explicitly (`false`, except Tests, which keep their version history). No schema change on Payload 3; prevents default versioning tables on Payload 4.
- Fixed: preview links list each page once, even when it has a published version and a newer draft; a page holding the test more than once shows how many times.

Migration impact: none.

## [0.2.0-rc.4] - 2026-11-03

### plugin

- Added Goals list and form pages inside Tests, reached through the "Manage goals" link. Migration impact: none.
- Centralized admin theme tokens and moved Tests above collection groups, after any host-provided leading navigation links.
- Audience list rules without fixed values now use keyboard-accessible chips and save arrays; fixed value lists keep their checkboxes, and existing comma-separated values remain readable.
- Styled the Puck Experiment block header, warning, version tabs, selected-version copy action, empty drop zones and creation panel for host editor resets and both admin themes. The self-contained stylesheet is exported as `@delmaredigital/payload-experiments/puck/editor.css`. Hosts must load it inside the editor iframe: in the CSS that builds the iframe stylesheet, add `@import "@delmaredigital/payload-experiments/puck/editor.css";` after `@import "tailwindcss";`. Alternatively, serve the exported file and append its URL to payload-puck's `editorStylesheets`, after the host stylesheet. The client import alone does not reach an iframe with `syncHostStyles: false`. A block already linked to a test no longer offers "Test this block"; it links to "Set up the test" while the test is a draft and to "View results" afterwards.
- Release workflow: prereleases now publish under their own npm dist-tag (`rc` for this line), not `next`, and a tag whose version, or whose CHANGELOG notes, do not match the package is refused before publishing. Install release candidates with `@rc` or an exact version.

Migration impact: none. The Tests import-map path is unchanged.

## [0.2.0-rc.3] - 2026-11-02

### plugin

**Fixed**

- Start and the other actions failed with 'The following field is invalid: Experiment' on hosts with numeric ids.
- The Tests home failed to load summaries when the browser or server encoded the comma in the ids list.

Migration impact: none. Host step: update the package pin; no other action is needed when upgrading from rc.2. The importMap is unchanged.

## [0.2.0-rc.2] - 2026-11-02

### plugin

**Fixed**

- Fixed `next build` failing on Next 16 for hosts whose route handlers or Payload config import `/rsc`, with "Could not parse module … app-route/vendored/contexts/app-router-context.js". In 0.2.0-rc.1, `/rsc` re-exported the Tests server views, which import `next/navigation`. The views now live on `@delmaredigital/payload-experiments/admin/rsc`; `/rsc` is route-handler-safe again and an import-graph test keeps it so.

### BREAKING

- `ExperimentsRootView`, `CollectionListRedirect` and `CollectionEditRedirect` moved from `/rsc` to `/admin/rsc`. Update direct imports and run `payload generate:importmap` after upgrading: the admin path constants changed.
- Migration impact: none.

## [0.2.0-rc.1] - 2026-11-02

### plugin

**Added**

- A full-screen Tests admin surface at `/admin/experiments`, reached from a single "Tests" navigation link: a home that groups tests (needs attention, running, ready to start, draft, decided, archived), a New test flow (a block on a page, or a setting), one test page with plain-language sections and an Advanced disclosure, a readiness banner that names the next step, and results with a recommendation sentence and Decide. Puck's Experiment block offers "Test this block" to create a test from the page.
- `ResultsResponse.decision` lets results readers without manage access see the winner.
- `verdict.worstArm` identifies the worse version on snapshots computed from this version.
- Optional `admin.editorUrl`, `admin.previewUrl` and `admin.descriptions` host configuration, validated at registration and kept server-side.
- Optional `FlagPoint.description` for setting help text.
- `summary.ready` for draft and stopped tests when the caller can manage tests, using shared readiness reads across the batch.
- Block preflight placements include optional `url` and `editorUrl` host links and per-slot content counts in `slots`.
- Public `ReadinessCode` type covering the 28 readiness checks.

**Changed**

- The old experiments edit-form components are no longer mounted. Goals and Test groups fields now have plain-language labels and descriptions.
- New tests default to a 28-day planned duration. Preflight suggests a duration from power and reach even when a duration is saved.
- Experiments list, edit and results routes hand over to the new Tests views. Experiments, layers and metrics leave the admin navigation while their routes remain reachable.
- Metrics are labelled Goals; layers are labelled Test groups (advanced).
- Experiment versions are capped at 50 per test.

**Fixed**

- Start stays disabled, with the reason shown, until a test can start; the readiness banner names the next step. Previously Start could be pressed and then refused without a reason.

**Removed**

- The `listSummary` list column and these `/admin/client` exports: `StatusCell`, `SummaryCell`, `ExperimentActions`, `LockedFieldNotice`, `FlagPointSelect`, `ArmsField`, `AllocationField`, `TargetingAttributeField`, `TargetingOpField`, `TargetingValueField`, `ReviewPanel`, `PhaseHistory`, `ResultsView`.

**Migration impact**

- None (no column changes). At the release commit, regenerating the schema fixture and restoring its provenance header leaves `git diff --stat -- tests/_fixtures/generated-schema.ts` with no output.

### BREAKING

- `/admin/client` no longer exports `StatusCell`, `SummaryCell`, `ExperimentActions`, `LockedFieldNotice`, `FlagPointSelect`, `ArmsField`, `AllocationField`, `TargetingAttributeField`, `TargetingOpField`, `TargetingValueField`, `ReviewPanel`, `PhaseHistory` or `ResultsView`. Run `payload generate:importmap` and commit the regenerated import map; any host code importing these names must drop them. The Tests surface is registered through `admin.dependencies`, so without the regenerated import map the Tests routes show a 'not installed' message instead of the Tests screen.

## [0.1.0-rc.7] - 2026-11-01

### plugin

**Fixed**

- Flag experiments created by a request without manage access (migrations, scripts) no longer roll back the caller's transaction: the flag-params hook read xp-state with access checks, and Payload killed the transaction on Forbidden before the hook swallowed the error.
- The layers beforeDelete hook reads referencing experiments without a second access check, so a refused nested read cannot kill the caller's transaction or hide a referencing experiment. Read errors propagate and abort the delete.

**Migration impact**

- None.

## [0.1.0-rc.6] - 2026-11-01

### plugin

**Fixed**

- The release workflow builds the whole workspace before packing, so the plugin's
  declaration build finds the stats package.
- 0.1.0-rc.4 and 0.1.0-rc.5 were tagged but never reached npm; their changes first
  ship in this version.

**Migration impact**

- None.

## [0.1.0-rc.5] - 2026-11-01

### plugin

**Fixed**

- CI typecheck passes on Linux; the admin arm-select test fixture now declares
  `hideGutter`. Test-only, no runtime change.
- 0.1.0-rc.4 was tagged but never published (the Linux typecheck failed before
  the publish job ran); its changes first ship in this version.

**Migration impact**

- None.

## [0.1.0-rc.4] - 2026-11-01

### plugin

**Added**

- Object-form `eventSources` entries (`{ name, clientWritable }`) so a server-only
  event can be a metric without accepting browser writes.

**Fixed**

- The plugin package now exports `./package.json`.

**Migration impact**

- None. Bare-string `eventSources` entries keep their existing behavior.

## [0.1.0-rc.3] - 2026-10-31

### plugin

**Fixed**

- A content slot with no running experiment now renders exactly as it does with
  experiments turned off, with no extra wrapper element around its content.

**Migration impact**

- None.

## [0.1.0-rc.2] - 2026-10-31

### plugin

**Added**

- Optional frozen exposure dimensions from server-computed request attributes
  (`events.dimensions`), and retention batches indexed by experiment, event type and time.
- Experiment actions: decide a winner, release a holdout, and archive a stopped
  experiment or a decided experiment after making the winner permanent, discarding
  it, or confirming that a developer has hard-coded a code experiment's winner.
  Delete draft or archived experiments with their rounds, events and results snapshots.
- Permanent content: make the winner permanent for block, flag and page experiments.
  Blocks replace experiment slots with the winning content; flags keep the winning
  defaults and can update host content; pages keep serving the winner with its
  canonical URL. Pages that are localized, have hidden fields, or have fields the
  manager cannot read or update are refused individually, with a report of pages
  that still need a hand edit.
- Results: `runResults` from `/rsc` for a host-owned cron route, with a time budget
  that bounds waiting for hung metric sources and database connections; results,
  experiment-summary and recompute endpoints supply the admin's results and list
  summaries.
- Analysis: frequentist inference with sequential testing, Bayesian comparisons,
  CUPED variance reduction, guardrails, sample-ratio mismatch (SRM) checks, power
  estimates and plain-English verdicts.
- Retention: by default, events are deleted 180 days after an experiment's final
  round ends, never while any round is open.
- Content-change tracking: `captureContentBaseline` from `/rsc` for draft-enabled
  host collections outside Puck; publish markers compare with the previously
  published content, including the first publish of a page created as a draft.

**Changed**

- Input refusals: 400 is reserved for requests that cannot be parsed against the
  declared schema; well-formed requests that cannot be accepted receive 422 with
  a distinct refusal code. New codes are `undeclared-targeting-key`,
  `invalid-targeting-rule`, `duplicate-metric`, `unknown-metric-source`,
  `too-many-ids`, `invalid-phase`, `invalid-ids` and `recompute-failed`.
- Verdicts recommend the variant with the larger improvement in the metric's
  direction, including metrics where lower is better.

**Migration impact**

- Since rc.1: new nullable `xp-events.dimensions` JSON column and composite
  `(experiment_id, type, ts)` retention index. The host runs `payload migrate:create`, then
  `payload migrate` for rc.2.
- Hosts that declare a `staff` attribute must create their server runtime with
  `defineExperimentsServerRuntime` and pass an `attributesOf` function; startup
  refuses the configuration without it.

**Known gaps**

- Exposure dimensions can be recorded, but results cannot yet be broken down by
  those dimensions.

## [0.1.0-rc.1] - 2026-10-31

### plugin

**Added**

- Data and access: experiment, round, layer, metric, event, identity and results
  snapshot collections, plus the experiment state global. Required `access.manage`
  and configurable `readResults` permissions, with every access operation explicit.
- Manifest: compiled experiment configuration, revision-based caching, a protected
  manifest endpoint, and Postgres and HTTP loaders.
- Next.js runtime: `createExperimentProxy`, `resolveExperiments` and
  `applyExperiments`; signed `xp_id` cookies, `x-xp-assignments` and `x-xp-request`
  headers; consent handling, preview links and whole-page rewrites.
- Server readers and writes from `/rsc`: `getAssignments`, `resolveExperimentData`,
  `getFlagPoint`, `toClientAssignments`, `recordExposures`, `trackConversion`,
  `linkIdentity`, `eraseUser`, `recordContentChange`, `experimentMetadata` and
  `experimentSitemapFilter`. Exposure logging counts rendered content rather than
  assignment alone.
- Client integration: `ExperimentsProvider`, `useFlagPoint`, `useExperiment`,
  `ExperimentPageview` and `trackConversionBeacon`, with explicit exposure calls
  and allow-listed client assignments.
- Events: `POST /xp/events` verifies signed cookies, recomputes assignments before
  accepting exposures, restricts conversions to client-writable sources, limits
  request size and supports the host's rate limiter.
- Experiment actions: start, raise allocation, add a supporting metric or
  guardrail, and stop; setup preflight checks and preview-token endpoints.
- Puck and host content: `ExperimentSlot`, `ExperimentSlotEditor`,
  `createExperimentSlotField` and `createArmSelectField`; content-change recording
  on publish, installed host hooks that never throw, and `puck.collections`
  registrations accepting `{ slug, field? }` for custom content fields.
- Admin: What, Who, Groups, Metrics and Review tabs; typed targeting and group
  fields, setup checks, placements, preview links and duration estimates. Status
  cells, round history, layer usage, action confirmations and a Results view with
  group comparisons, data-quality details and charts are available. Results and
  list summaries still need the results services listed below.

**Migration impact**

- Initial schema: the host runs `payload migrate:create`, then `payload migrate`.
  Collections: `xp-experiments`, `xp-phases`, `xp-layers`, `xp-metrics`, `xp-events`,
  `xp-identities` and `xp-results-snapshots`. Global: `xp-state`.

**Known gaps**

- Deciding a winner, releasing a holdout, archiving and deleting experiments are
  not available yet.
- Making the winner permanent content is not available yet.
- Computed results are not available yet: the results run (`runResults`) and the
  results, recompute and experiment-summary endpoints are still to come, so the
  admin cannot show computed results or list summaries.

## [0.1.0] - 2026-10-30

### stats

- Initial engine: assignment, statistics/CUPED, sequential and Bayesian tests,
  SRM, mid-experiment and pre-experiment power, capping/aggregation, parity
  harness and drift job.
