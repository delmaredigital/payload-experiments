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

The plugin verifies signed visitor identities and assignment context, including the visitor cookie's issue and renewal times. It uses Fetch Metadata to check browser event origins, with a configured public origin for older clients that send Origin or Referer. It checks that each browser exposure matches the current round, policy, and assigned version.

Rate-limit both browser events and new visitor IDs by trusted client address, and filter automated traffic at your platform. Set `events.rateLimit` or `rateLimitUnit` to `false` only when an upstream control such as a firewall rule limits the events route or the page requests that issue visitor IDs, respectively. That choice removes the plugin's limiter for that traffic. Without the upstream limit, the plugin places no rate limit on the corresponding browser event requests or visitor ID issuance. Size limits for shared addresses such as campus and office networks.

The assigned version is visible in the page for browser-reported exposure policies and flag points. Issuance limits, event limits, and server-recorded goals protect results. Activity across many client addresses can still affect browser-reported events. A parent-domain cookie requires trusting every sibling host that can receive or set it.

The timing warning compares activity within seconds of visitor ID issuance across versions. A quicker page design and immediate scripted activity can both produce the warning. Scripted activity that waits beyond the timing window falls outside the check. The warning leaves the verdict and counts unchanged.

## Supported Versions

Pre-1.0: fixes are released against the latest published version only.

## Disclosure

Coordinated disclosure. Once a fix is published we issue a GitHub Security Advisory crediting the reporter with their permission.
