# Dreamshift Reliability Lab

Live interactive workbench and live-verified patch suite for [`dreamshiftdev/dreamshift`](https://github.com/dreamshiftdev/dreamshift) at commit `66388f5` (`v0.6.4`).

**Live demo:** <https://roboht.github.io/dreamshift-reliability-lab/>

![Dreamshift Reliability Lab — Connectors and Keys](docs/uat/01-connectors-lab.png)

## What this came from

I cloned, built, and ran `dreamshiftdev/dreamshift` (`66388f5`, Node `v22.24.0` in WSL2) locally at `http://localhost:5271`, walked through the `#/welcome` interactive demo, onboarding, Settings, Keys, Connectors, and To-dos in Chrome, and audited the 206 open issues against the 356 open pull requests on `dreamshiftdev/dreamshift`.

That hands-on run turned up five unclaimed issues (zero open PRs) across connectors, usage ledger durability, public-suffix send-login filtering, and web client lifecycle cleanup. Every patch in `patches/` was applied cleanly on top of `66388f5`, verified against Dreamshift's own `node --test` suite (104/104 passing), `pnpm typecheck` (0 errors), `pnpm build`, and live browser inspection.

## Verified patches included (`patches/`)

| Patch | Target files | What it fixes | Verification on `66388f5` |
|---|---|---|---|
| [`01-connector-accounts-and-registry-keys.patch`](patches/01-connector-accounts-and-registry-keys.patch) | `kit/lib/connectors.mjs`, `server/routes/connectorcatalog.ts` | Stops `taskdesk add <service> --email <2nd>` without `--account` from silently overwriting an existing account and sharing its `MS365_MCP_TOKEN_CACHE_PATH` (`#6162` residual after `#6258`); stops Web Connect from overwriting a pending login with a different email; maps colliding MCP Registry key prefixes (`weather-2` -> `MCP_WEATHER_2_TOKEN`) in `accountKey` and `serviceKey` (`#6164` residual). | `kit/test/connector-accounts.test.mjs` (7/7), `server/connectorconnect.test.ts` (16/16) |
| [`02-usagelog-durable-write-sync.patch`](patches/02-usagelog-durable-write-sync.patch) | `server/usagelog.ts` | Replaces destructive pre-write `pending.delete()` + `fs.appendFileSync` with UTF-8 byte-counted `fs.writeSync`, bounded pending retry retention, and leading-newline torn-line isolation (`#1843`). Recovers 100% of rows with 0 drops and 0 duplicates across every partial-write byte offset `0..N`. | `server/usagelog.test.ts` (32/32, including exhaustive every-byte short-write sweep) |
| [`03-sitefilter-public-suffix-guards.patch`](patches/03-sitefilter-public-suffix-guards.patch) | `server/sitefilter.ts`, `server/sitelogins.ts` | Excludes bare public and private suffixes (`.github.io`, `.vercel.app`, `.co.uk`, `.pages.dev`) from `sitesOf()` handoff candidates and prevents `sitelogins.siteOf()` from falling back to the last two labels for bare suffixes (`#2715` residual), while keeping `blockedSite('googleapis.com')` unchanged. | `server/sitefilter.test.ts` (10/10), `server/sitelogins.test.ts` (39/39) |
| [`04-web-polling-and-demo-browser-leaks.patch`](patches/04-web-polling-and-demo-browser-leaks.patch) | `web/Browser.tsx`, `web/ConnectorCatalog.tsx` | Stops the parked `ServerBrowser` inside `#/welcome` demo mode from firing `POST /api/browser/ticket` every 4 seconds indefinitely (`inDemo()` guard); increments `seq.current` in `useCatalogList` cleanup so closing Settings while `GET /api/connectors/catalog` is in flight cancels orphaned 5-second background polling. | `pnpm typecheck`, `pnpm build`, live re-run on `http://localhost:5271/#/welcome` (0 `browser/ticket` retries) |

## Interactive labs in the live app

1. **Connectors & Keys (`1`):** Interactive simulator of `kit/lib/connectors.mjs` and `server/routes/connectorcatalog.ts` comparing upstream `66388f5` against patched behavior across CLI `ms365` overwrites, pending Web Connect takeovers, and colliding MCP Registry `weather-2` key remapping.
2. **Usage Ledger Chaos (`2`):** Byte-offset fault injector (`0..N` slider) plus one-click full byte-offset sweep comparing upstream `66388f5`, naive retry (`#2056`), and byte-counted `writeSync` with a live UTF-8 disk segment visualizer.
3. **Send-Login PSL Audit (`3`):** Real `tldts` (Public Suffix List + private domains) cookie-jar picker (`sitesOf`) and `sitelogins.siteOf` approval host auditor with custom host/cookie entry.
4. **Web Lifecycle Leaks (`4`):** Interactive timeline comparison of `#/welcome` demo retries and `ConnectorCatalog` unmount polling leaks alongside the real timestamped network and console trace captured from `http://localhost:5271`.
5. **60-Case Evals & Patches (`5`):** Live 60-case deterministic conformance matrix (18/60 passing on upstream `66388f5`, 60/60 passing on patched, 42 bug regressions fixed) plus syntax-highlighted, copyable, downloadable unified diffs for all four patches.

## How it was tested

- **Upstream Dreamshift repo (`dreamshiftdev/dreamshift` @ `66388f5`, Node `v22.24.0`):**
  ```bash
  node --test kit/test/connector-accounts.test.mjs server/connectorconnect.test.ts server/usagelog.test.ts server/sitefilter.test.ts server/sitelogins.test.ts web/connectorBrowse.test.ts
  # 104 passed, 0 failed
  pnpm typecheck
  pnpm build
  ```
- **This workbench (`dreamshift-reliability-lab`):**
  ```bash
  npm test    # 14 Vitest tests covering all 4 engines, 4 real patches, and all 60 eval cases
  npm run build
  ```
- **Live end-to-end UAT:** Verified live on <https://roboht.github.io/dreamshift-reliability-lab/> across all five tabs, interactive sliders/inputs, byte-offset sweep, eval filters, patch viewer, and mobile viewport. Screenshots are in [`docs/uat/`](docs/uat/).
