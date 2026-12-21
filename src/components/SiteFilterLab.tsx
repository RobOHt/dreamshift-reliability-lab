import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Filter,
  GlobeLock,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  SAMPLE_COOKIES,
  SAMPLE_HOSTS,
  auditHosts,
  sitesOf,
  type CookieItem,
  type HostAuditRow,
  type SiteListEntry,
} from '../engine/sitefilter';

const QUICK_DOMAINS = [
  '.netlify.app',
  'app.stripe.com',
  '.s3.amazonaws.com',
  'staging.vercel.app',
  '.co.uk',
];

type RiskFilter = 'all' | 'suffix-leak' | 'blocked' | 'safe';

function CookieJarColumn({
  title,
  variant,
  entries,
}: {
  title: string;
  variant: 'upstream' | 'patched';
  entries: SiteListEntry[];
}) {
  const suffixLeaks = entries.filter((e) => e.isPublicSuffix && !e.blocked).length;

  return (
    <div className={`card ${variant === 'upstream' ? 'card-upstream' : 'card-patched'}`}>
      <div className="card-header">
        <div>
          <h3 className="card-title">
            {variant === 'upstream' ? (
              <ShieldAlert size={15} className="text-rose" />
            ) : (
              <ShieldCheck size={15} className="text-emerald" />
            )}
            <span>{title}</span>
          </h3>
          <p className="card-subtitle">
            {variant === 'upstream'
              ? 'Exposes bare public suffixes with blocked set to null'
              : 'Drops bare public suffixes while keeping real customer subdomains'}
          </p>
        </div>
        <div className="pill-group">
          <span className="badge badge-zinc mono num">{entries.length} sites</span>
          <span
            className={`badge mono num ${
              suffixLeaks > 0 ? 'badge-rose' : 'badge-emerald'
            }`}
          >
            {suffixLeaks} suffix leaks
          </span>
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="text-dim" style={{ fontSize: 12.5 }}>
          No sites returned for this cookie jar.
        </div>
      ) : (
        <div className="jar-list">
          {entries.map((entry, idx) => {
            const isLeak = entry.isPublicSuffix && !entry.blocked;
            const isSafeSubdomain =
              variant === 'patched' &&
              !entry.isPublicSuffix &&
              !entry.blocked &&
              entry.site.split('.').length >= 3;
            return (
              <div
                key={`${entry.site}-${idx}`}
                className={`jar-row ${
                  isLeak ? 'jar-row-leak' : isSafeSubdomain ? 'jar-row-safe' : ''
                }`}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  {isLeak ? (
                    <AlertTriangle size={14} className="text-rose" />
                  ) : (
                    <CheckCircle2
                      size={14}
                      className={entry.blocked ? 'text-amber' : 'text-emerald'}
                    />
                  )}
                  <span
                    className="mono"
                    style={{
                      fontWeight: 600,
                      color: isLeak ? 'var(--rose-bright)' : 'var(--text-primary)',
                      wordBreak: 'break-all',
                    }}
                  >
                    {entry.site}
                  </span>
                </div>

                <div className="pill-group">
                  <span className="badge badge-zinc mono num">
                    {entry.cookies} {entry.cookies === 1 ? 'cookie' : 'cookies'}
                  </span>
                  <span
                    className={`badge mono ${
                      entry.blocked
                        ? 'badge-amber'
                        : isLeak
                          ? 'badge-rose'
                          : 'badge-emerald'
                    }`}
                  >
                    blocked: {entry.blocked ?? 'null'}
                  </span>
                  {entry.isPublicSuffix && (
                    <span className="badge badge-rose">Public Suffix</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function SiteFilterLab() {
  const [cookies, setCookies] = useState<CookieItem[]>(() => [...SAMPLE_COOKIES]);
  const [hosts, setHosts] = useState<string[]>(() => [...SAMPLE_HOSTS]);
  const [domainInput, setDomainInput] = useState('');
  const [customCount, setCustomCount] = useState(0);
  const [riskFilter, setRiskFilter] = useState<RiskFilter>('all');

  function addCustomDomain(rawValue: string) {
    const cleaned = rawValue.trim();
    if (!cleaned) return;

    setCookies((prev) => [
      {
        name: 'session_id',
        value: 'demo_cookie_val',
        domain: cleaned,
        path: '/',
        httpOnly: true,
        secure: true,
      },
      ...prev,
    ]);

    setHosts((prev) => (prev.includes(cleaned) ? prev : [cleaned, ...prev]));
    setCustomCount((prev) => prev + 1);
    setDomainInput('');
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    addCustomDomain(domainInput);
  }

  function handleReset() {
    setCookies([...SAMPLE_COOKIES]);
    setHosts([...SAMPLE_HOSTS]);
    setCustomCount(0);
    setDomainInput('');
    setRiskFilter('all');
  }

  const upstreamJar = useMemo(() => sitesOf(cookies, 'upstream'), [cookies]);
  const patchedJar = useMemo(() => sitesOf(cookies, 'patched'), [cookies]);
  const auditRows = useMemo(() => auditHosts(hosts), [hosts]);

  const counts = useMemo(() => {
    let suffixLeak = 0;
    let blocked = 0;
    let safe = 0;
    for (const row of auditRows) {
      if (row.risk === 'suffix-leak') suffixLeak += 1;
      else if (row.risk === 'blocked') blocked += 1;
      else safe += 1;
    }
    return { all: auditRows.length, suffixLeak, blocked, safe };
  }, [auditRows]);

  const filteredAuditRows = useMemo<HostAuditRow[]>(() => {
    if (riskFilter === 'all') return auditRows;
    return auditRows.filter((row) => row.risk === riskFilter);
  }, [auditRows, riskFilter]);

  return (
    <div className="lab-stack">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <GlobeLock size={15} className="text-amber" />
              Test Any Domain or Cookie Host
            </h2>
            <p className="card-subtitle">
              Add a bare public suffix or normal application host to evaluate both the send-login cookie jar picker and sitelogins approval filter.
            </p>
          </div>
          <div className="pill-group">
            {customCount > 0 && (
              <span className="badge badge-amber mono num">+{customCount} custom</span>
            )}
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={handleReset}
            >
              <RotateCcw size={13} />
              Reset Defaults
            </button>
          </div>
        </div>

        <form className="inline-form" onSubmit={handleSubmit}>
          <input
            className="input mono"
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            placeholder="Try .netlify.app, app.stripe.com, co.uk, or alice.github.io"
            aria-label="Domain or cookie host to test"
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!domainInput.trim()}
          >
            <Plus size={14} />
            Add Domain
          </button>
        </form>

        <div className="chip-row">
          {QUICK_DOMAINS.map((sample) => (
            <button
              key={sample}
              type="button"
              className="pill mono"
              onClick={() => addCustomDomain(sample)}
            >
              <Plus size={11} />
              {sample}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="card-header" style={{ marginBottom: 10 }}>
          <div>
            <h2 className="card-title">Send-Login sitesOf() Cookie Jar Picker</h2>
            <p className="card-subtitle">
              Preloaded with {cookies.length} jar entries. Bare public suffixes leak as selectable sites upstream and disappear cleanly once patched.
            </p>
          </div>
        </div>
        <div className="grid-2">
          <CookieJarColumn
            title="Upstream 66388f5"
            variant="upstream"
            entries={upstreamJar}
          />
          <CookieJarColumn
            title="Patched Guard"
            variant="patched"
            entries={patchedJar}
          />
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Filter size={15} className="text-amber" />
              sitelogins.siteOf() Approval Host Audit
            </h2>
            <p className="card-subtitle">
              Highlights every bare public suffix that upstream siteOf() accepted as an approval scope and verifies the patched output.
            </p>
          </div>
          <div className="pill-group">
            <button
              type="button"
              className={`pill ${riskFilter === 'all' ? 'pill-active' : ''}`}
              onClick={() => setRiskFilter('all')}
            >
              All ({counts.all})
            </button>
            <button
              type="button"
              className={`pill ${riskFilter === 'suffix-leak' ? 'pill-active' : ''}`}
              onClick={() => setRiskFilter('suffix-leak')}
            >
              Suffix Leaks ({counts.suffixLeak})
            </button>
            <button
              type="button"
              className={`pill ${riskFilter === 'blocked' ? 'pill-active' : ''}`}
              onClick={() => setRiskFilter('blocked')}
            >
              Blocked ({counts.blocked})
            </button>
            <button
              type="button"
              className={`pill ${riskFilter === 'safe' ? 'pill-active' : ''}`}
              onClick={() => setRiskFilter('safe')}
            >
              Safe ({counts.safe})
            </button>
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Input Host</th>
                <th>Normalized Site</th>
                <th>Upstream siteOf</th>
                <th>Patched siteOf</th>
                <th>Block Reason</th>
                <th>Classification</th>
              </tr>
            </thead>
            <tbody>
              {filteredAuditRows.map((row, idx) => {
                const rowClass =
                  row.risk === 'suffix-leak'
                    ? 'row-danger'
                    : row.risk === 'blocked'
                      ? 'row-warning'
                      : '';
                return (
                  <tr key={`${row.input}-${idx}`} className={rowClass}>
                    <td className="mono" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                      {row.input}
                    </td>
                    <td className="mono text-muted">
                      {row.normSite ?? 'null'}
                    </td>
                    <td
                      className={`mono ${
                        row.risk === 'suffix-leak' ? 'text-rose' : 'text-secondary'
                      }`}
                    >
                      {row.siteloginsUpstream}
                    </td>
                    <td
                      className={`mono ${
                        row.risk === 'suffix-leak' ? 'text-emerald' : 'text-secondary'
                      }`}
                    >
                      {row.siteloginsPatched}
                    </td>
                    <td className="mono text-muted" style={{ fontSize: 12 }}>
                      {row.blockedReason ?? 'none'}
                    </td>
                    <td>
                      {row.risk === 'suffix-leak' && (
                        <span className="badge badge-rose">Suffix Leak Fixed</span>
                      )}
                      {row.risk === 'blocked' && (
                        <span className="badge badge-amber">Blocked</span>
                      )}
                      {row.risk === 'safe' && (
                        <span className="badge badge-emerald">Safe</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
