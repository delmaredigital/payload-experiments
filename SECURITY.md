# Security Policy

## Reporting a Vulnerability

`@delmaredigital/payload-experiments` runs in the request path of consuming sites and writes to their database, so security issues can have significant impact. Please report vulnerabilities privately.

**Preferred:** [GitHub private vulnerability reporting](https://github.com/delmaredigital/payload-experiments/security/advisories/new).

**Alternative:** Email [security@delmaredigital.com](mailto:security@delmaredigital.com).

Include a description and impact, steps to reproduce, affected versions, and any suggested fix.

**Please do not open a public GitHub issue for security vulnerabilities.**

## Scope

In scope:

- Access-control bypasses on experiment, metric, layer or event collections
- Event ingestion abuse (spoofed exposures or conversions, oversized or unbounded writes)
- Information disclosure through the manifest or results endpoints
- Cookie or header handling in the Next.js runtime helpers
- Insecure defaults

Out of scope (report upstream): issues in [Payload CMS](https://github.com/payloadcms/payload), [Next.js](https://github.com/vercel/next.js), [Puck](https://github.com/puckeditor/puck) or transitive dependencies.

## Browser event threat model

The plugin verifies signed visitor identities and assignment context, including the visitor cookie's issue and renewal times. It also accepts browser events for user tests with a server-verified sign-in. It uses Fetch Metadata to check browser event origins, with a configured public origin for older clients that send Origin or Referer. It checks that each browser exposure matches the current round, policy, and assigned version.

Use signing secrets of at least 32 characters, including previous keys kept for rotation.

New visitor IDs are issued on eligible document or App Router navigations. Set `skipProxyUrlNormalize: true` in Next.js to preserve the App Router headers. Without it, visitors who follow in-site links or continue after accepting consent without a full page load wait until their next full page load to enroll. Marked prefetches leave issuance capacity unused. Keep full prefetch (`prefetch={true}`, `router.prefetch` with full kind, and dynamic prefetch on hover) off on routes covered by the experiment proxy. The proxy sees it as a real navigation, so it can issue an ID and record a view for a `render` test on a page the visitor may never open. A server action that redirects and a Pages Router data request leave enrollment to the next eligible page request.

When the legacy cutoff is reached, both original and upgraded cookies for IDs that predate rc.9 expire. Their next eligible navigation can issue a new ID.

Rate-limit new visitor IDs by trusted client address, and combine a per-visitor or per-user limit for browser events with a higher address cap. Size the address caps for shared networks such as campuses and offices. Set `events.rateLimit` or `rateLimitUnit` to `false` only when an upstream control such as a firewall rule limits the corresponding route.

Someone with several client addresses can still obtain IDs up to the configured limits and send browser-reported activity. The timing warning only detects activity within seconds of arrival. Use only server-recorded goals to decide outcomes that matter. A parent-domain cookie requires trusting every sibling host that can receive or set it.

## Supported Versions

Pre-1.0: fixes are released against the latest published version only.

## Disclosure

Coordinated disclosure. Once a fix is published we issue a GitHub Security Advisory crediting the reporter with their permission.
