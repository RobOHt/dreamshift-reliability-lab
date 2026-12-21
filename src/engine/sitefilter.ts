import { getDomain, getDomainWithoutSuffix, getPublicSuffix } from 'tldts';

export interface CookieItem {
  name: string;
  value: string;
  domain: string;
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
  partitionTopSite?: string;
}

export interface SiteListEntry {
  site: string;
  cookies: number;
  blocked: string | null;
  isPublicSuffix: boolean;
}

export interface HostAuditRow {
  input: string;
  normSite: string | null;
  blockedReason: string | null;
  siteloginsUpstream: string;
  siteloginsPatched: string;
  isBarePublicSuffix: boolean;
  risk: 'safe' | 'blocked' | 'suffix-leak';
}

const PSL_OPTIONS = { allowPrivateDomains: true } as const;

const SECOND_LEVEL = new Set([
  'co',
  'com',
  'org',
  'net',
  'gov',
  'edu',
  'ac',
  'ne',
  'or',
  'go',
]);

const BLOCKED_PROVIDERS: Record<string, string> = {
  google: 'Identity & email provider (Google)',
  microsoft: 'Identity & email provider (Microsoft)',
  microsoftonline: 'Identity & SSO provider (Microsoft)',
  live: 'Identity & email provider (Microsoft Live)',
  outlook: 'Identity & email provider (Outlook)',
  office: 'Identity & productivity suite (Office 365)',
  apple: 'Identity provider (Apple ID)',
  icloud: 'Identity & email provider (iCloud)',
  okta: 'Enterprise SSO provider (Okta)',
  auth0: 'Enterprise SSO provider (Auth0)',
  '1password': 'Password manager vault (1Password)',
  bitwarden: 'Password manager vault (Bitwarden)',
  lastpass: 'Password manager vault (LastPass)',
  dashlane: 'Password manager vault (Dashlane)',
  proton: 'Encrypted email & identity provider (Proton)',
  paypal: 'Consumer banking / payment wallet (PayPal)',
  chase: 'Retail banking institution (Chase)',
  bankofamerica: 'Retail banking institution (Bank of America)',
  wellsfargo: 'Retail banking institution (Wells Fargo)',
  citibank: 'Retail banking institution (Citibank)',
  coinbase: 'Cryptocurrency custody exchange (Coinbase)',
  kraken: 'Cryptocurrency custody exchange (Kraken)',
  binance: 'Cryptocurrency custody exchange (Binance)',
};

/**
 * Strips protocol, credentials, path, port, and leading/trailing dots into a bare lowercase hostname.
 */
export function bareHost(domain: string): string {
  let s = (domain ?? '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('://')) {
    try {
      s = new URL(s).hostname.toLowerCase();
    } catch {
      s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
    }
  }
  const slashIdx = s.search(/[/?#]/);
  if (slashIdx >= 0) s = s.slice(0, slashIdx);
  const atIdx = s.lastIndexOf('@');
  if (atIdx >= 0) s = s.slice(atIdx + 1);
  // Strip port if not bare IPv6
  if (!s.startsWith('[')) {
    const colonIdx = s.indexOf(':');
    if (colonIdx >= 0) s = s.slice(0, colonIdx);
  }
  return s.replace(/^\.+|\.+$/g, '');
}

function isBareSuffix(host: string): boolean {
  if (!host) return false;
  return getPublicSuffix(host, PSL_OPTIONS) === host;
}

/**
 * Mirrors `siteOf()` in `server/sitefilter.ts`: resolves registrable domain via PSL
 * (`allowPrivateDomains: true`), falling back to the bare host when `getDomain` returns null.
 */
export function siteOfFilter(domain: string): string {
  const h = bareHost(domain);
  if (!h) return '';
  return getDomain(h, PSL_OPTIONS) ?? h;
}

/**
 * Normalizes a host or URL to its registrable site, rejecting bare public/private suffixes,
 * single-label hosts, IPs, and invalid domains.
 */
export function normSite(input: string): string | null {
  const h = bareHost(input);
  if (!h || !h.includes('.') || /[\s*]/.test(h)) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return null;
  if (isBareSuffix(h)) return null;
  const d = getDomain(h, PSL_OPTIONS);
  if (!d || isBareSuffix(d)) return null;
  return d;
}

/**
 * Returns a human-readable block reason when `site` belongs to a blocked identity,
 * password-manager, or banking provider; returns `null` when handoff is allowed.
 *
 * Uses `getDomainWithoutSuffix` so e.g. `accounts.google.co.uk` is blocked (`google`)
 * while `googleapis.com` (`googleapis`) stays allowed.
 */
export function blockedSite(site: string): string | null {
  const h = bareHost(site);
  if (!h || isBareSuffix(h)) return null;
  const d = getDomain(h, PSL_OPTIONS);
  if (!d) return null;
  const rootLabel = getDomainWithoutSuffix(d, PSL_OPTIONS);
  if (!rootLabel) return null;
  return BLOCKED_PROVIDERS[rootLabel] ?? null;
}

/**
 * Aggregates cookie handoff candidates by site.
 *
 * - `upstream`: includes bare public/private suffixes (`.github.io`, `.vercel.app`, `.co.uk`)
 *   as valid handoff candidates because `siteOfFilter` falls back to the bare host (#2715 residual).
 * - `patched`: filters out any candidate where `getPublicSuffix(s, { allowPrivateDomains: true }) === s`.
 */
export function sitesOf(
  cookies: CookieItem[],
  mode: 'upstream' | 'patched',
): SiteListEntry[] {
  const counts = new Map<string, number>();
  for (const c of cookies) {
    if (!c?.domain) continue;
    const s = siteOfFilter(c.domain);
    if (!s) continue;
    if (mode === 'patched' && isBareSuffix(s)) continue;
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([site, count]) => ({
      site,
      cookies: count,
      blocked: blockedSite(site),
      isPublicSuffix: isBareSuffix(site),
    }))
    .sort((a, b) => b.cookies - a.cookies || a.site.localeCompare(b.site));
}

/**
 * Mirrors `siteOf()` in `server/sitelogins.ts`.
 *
 * - `upstream`: when `getDomain()` returns `null` on bare suffixes (`github.io`, `vercel.app`,
 *   `pages.dev`, `co.uk`), falls back to the last 2 labels and emits the suffix itself as an
 *   approval site (#2715 residual).
 * - `patched`: returns `''` whenever `getPublicSuffix(h, { allowPrivateDomains: true }) === h`.
 */
export function siteloginsSiteOf(
  host: string,
  mode: 'upstream' | 'patched',
): string {
  const h = bareHost(host);
  if (!h) return '';
  const r = getDomain(h, PSL_OPTIONS);
  if (r) return r;
  if (mode === 'patched' && isBareSuffix(h)) return '';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || !h.includes('.')) return h;
  const labels = h.split('.');
  const n =
    labels.length >= 3 &&
    labels[labels.length - 1].length === 2 &&
    SECOND_LEVEL.has(labels[labels.length - 2])
      ? 3
      : 2;
  return labels.slice(-n).join('.');
}

/**
 * Audits a list of hosts/domains across `normSite`, `blockedSite`, and upstream vs patched
 * `siteloginsSiteOf`.
 */
export function auditHosts(hosts: string[]): HostAuditRow[] {
  return hosts.map((input) => {
    const h = bareHost(input);
    const isBarePublicSuffix = isBareSuffix(h);
    const normalized = normSite(input);
    const blockedReason = normalized ? blockedSite(normalized) : null;
    const siteloginsUpstream = siteloginsSiteOf(input, 'upstream');
    const siteloginsPatched = siteloginsSiteOf(input, 'patched');

    let risk: HostAuditRow['risk'] = 'safe';
    if (isBarePublicSuffix || siteloginsUpstream !== siteloginsPatched) {
      risk = 'suffix-leak';
    } else if (blockedReason !== null) {
      risk = 'blocked';
    }

    return {
      input,
      normSite: normalized,
      blockedReason,
      siteloginsUpstream,
      siteloginsPatched,
      isBarePublicSuffix,
      risk,
    };
  });
}

export const SAMPLE_COOKIES: CookieItem[] = [
  { name: '_gh_sess', value: 'x1', domain: '.github.io', httpOnly: true, secure: true },
  { name: '_vercel_jwt', value: 'x2', domain: '.vercel.app', httpOnly: true, secure: true },
  { name: 'cf_clearance', value: 'x3', domain: '.pages.dev', secure: true },
  { name: 'sid_uk', value: 'x4', domain: '.co.uk', httpOnly: true },
  { name: 'alice_session', value: 'ok1', domain: 'alice.github.io', httpOnly: true, secure: true },
  { name: 'preview_token', value: 'ok2', domain: 'preview.myapp.vercel.app', secure: true },
  { name: 'shop_cart', value: 'ok3', domain: 'a.b.example.co.uk', secure: true },
  { name: 'SID', value: 'g1', domain: 'accounts.google.co.uk', httpOnly: true, secure: true },
  { name: 'api_pref', value: 'g2', domain: 'googleapis.com', secure: true },
  { name: 'cid', value: 's1', domain: 'stripe.com', httpOnly: true, secure: true },
  { name: 'run_sess', value: 'r1', domain: 'my-app.europe-west1.run.app', secure: true },
];

export const SAMPLE_HOSTS: string[] = [
  '.github.io',
  '.vercel.app',
  '.pages.dev',
  '.co.uk',
  'alice.github.io',
  'preview.myapp.vercel.app',
  'a.b.example.co.uk',
  'accounts.google.co.uk',
  'googleapis.com',
  'stripe.com',
  'my-app.europe-west1.run.app',
];
