# payload-experiments

> ⚠️ Upgrading to 0.5? Run `payload migrate:create` and apply the migration. [Upgrade instructions](https://plugins.delmaredigital.com/docs/experiments/upgrading)

No-code A/B testing for [Payload CMS](https://payloadcms.com) and Next.js, with statistics inside the admin and no vendor.

**Documentation:** [plugins.delmaredigital.com/docs/experiments](https://plugins.delmaredigital.com/docs/experiments) · [Quick start](https://plugins.delmaredigital.com/docs/experiments/quick-start) · [Installation](https://plugins.delmaredigital.com/docs/experiments/installation)

![A Test block in the Puck editor switching between the Original and Variant A, with the test's status, actions and traffic split in the sidebar](https://plugins.delmaredigital.com/images/experiments/switch-versions.gif)

| Package | npm | What it is |
|---|---|---|
| [`@delmaredigital/payload-experiments`](packages/payload-experiments) | [npm](https://www.npmjs.com/package/@delmaredigital/payload-experiments) | The Payload plugin: experiments, layers, metrics, events, Next.js runtime, results, admin views, optional Puck slot |
| [`@delmaredigital/experiments-stats`](packages/stats) | [npm](https://www.npmjs.com/package/@delmaredigital/experiments-stats) | Pure TypeScript statistics engine (GrowthBook `gbstats` port): assignment hashing, sequential and fixed-horizon tests, Bayesian effects, CUPED, SRM, power |

**Status:** pre-1.0 and published on npm. A minor release can require changes; see the [CHANGELOG](CHANGELOG.md).

## Why

Existing Payload A/B plugins route traffic and then hand "did it win?" to GA4 or PostHog. This plugin logs real exposures, measures the host's real outcomes through a small adapter interface, computes results with sequential-safe statistics validated against `gbstats`, and shows a plain-English verdict to the editor who created the test.

## Development

```bash
pnpm install
pnpm check     # typecheck + tests (including gbstats parity)
pnpm build
```


## License

MIT. Statistics methods are ported from [GrowthBook](https://github.com/growthbook/growthbook) `gbstats` (MIT, © GrowthBook, Inc.); see `packages/stats/NOTICE`.
