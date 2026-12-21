import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  CONNECTOR_PRESETS,
  simulateAddConnector,
  type AddAttempt,
  type AddOutcome,
  type StoredConnector,
} from '../engine/connectors';

interface KeyRow {
  id: number;
  key: string;
  value: string;
}

function keysRecordToRows(record: Record<string, string> | undefined, startId: number): KeyRow[] {
  if (!record) return [];
  return Object.entries(record).map(([key, value], idx) => ({
    id: startId + idx,
    key,
    value,
  }));
}

function OutcomeCard({
  title,
  variant,
  channel,
  outcome,
  siblingOk,
}: {
  title: string;
  variant: 'upstream' | 'patched';
  channel: 'cli' | 'web';
  outcome: AddOutcome;
  siblingOk: boolean;
}) {
  const hasHazard = Boolean(outcome.overwrittenConnector || outcome.sharedTokenCacheWith);
  const isUnexpectedReject = variant === 'upstream' && !outcome.ok && siblingOk;
  const statusPrefix = channel === 'web' ? 'HTTP' : 'CLI';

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
          <p className="card-subtitle">{outcome.message}</p>
        </div>
        <div className="pill-group">
          <span
            className={`badge mono num ${
              hasHazard || isUnexpectedReject
                ? 'badge-rose'
                : outcome.ok
                  ? 'badge-emerald'
                  : variant === 'patched'
                    ? 'badge-amber'
                    : 'badge-zinc'
            }`}
          >
            {statusPrefix} {outcome.status}
          </span>
          <span
            className={`badge ${
              hasHazard || isUnexpectedReject
                ? 'badge-rose'
                : outcome.ok
                  ? 'badge-emerald'
                  : 'badge-amber'
            }`}
          >
            {hasHazard
              ? 'Hazard'
              : isUnexpectedReject
                ? 'Rejected (Bug)'
                : outcome.ok
                  ? 'Accepted'
                  : 'Guarded'}
          </span>
        </div>
      </div>

      <div className="outcome-meta">
        <div className="meta-box">
          <div className="meta-box-label">Assigned Connector Name</div>
          <div className="meta-box-value">
            {outcome.assignedName ? outcome.assignedName : '(blocked before write)'}
          </div>
        </div>
        <div className="meta-box">
          <div className="meta-box-label">Stored Env Keys</div>
          <div className="meta-box-value">
            {outcome.storedKeys.length > 0 ? outcome.storedKeys.join(', ') : '(none)'}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
        {outcome.overwrittenConnector && (
          <div className="alert alert-rose">
            <AlertTriangle size={15} className="alert-icon" />
            <div>
              Silently overwrote existing connector <strong className="mono">{outcome.overwrittenConnector}</strong> without warning or suffix isolation.
            </div>
          </div>
        )}

        {outcome.sharedTokenCacheWith && (
          <div className="alert alert-rose">
            <AlertTriangle size={15} className="alert-icon" />
            <div>
              Token cache path collision with <strong className="mono">{outcome.sharedTokenCacheWith}</strong>. Both connectors read and clobber the same OAuth credentials file.
            </div>
          </div>
        )}

        {outcome.missingAccount && outcome.missingAccount.length > 0 && (
          <div className={`alert ${variant === 'patched' ? 'alert-emerald' : 'alert-amber'}`}>
            <CheckCircle2 size={15} className="alert-icon" />
            <div>
              Account distinction enforced. Required identity label for <strong className="mono">{outcome.missingAccount.join(', ')}</strong> before creating a second instance.
            </div>
          </div>
        )}

        {!hasHazard && variant === 'patched' && outcome.ok && (
          <div className="alert alert-emerald">
            <CheckCircle2 size={15} className="alert-icon" />
            <div>
              Added safely with distinct connector identity, isolated token cache path, and conflict-free env keys.
            </div>
          </div>
        )}
      </div>

      {outcome.mappedKeys.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <div className="meta-box-label" style={{ marginBottom: 6 }}>
            Registry Env Key Remapping
          </div>
          <div className="key-map-list">
            {outcome.mappedKeys.map((pair, idx) => (
              <span key={`${pair.from}-${pair.to}-${idx}`} className="key-map-pill">
                <KeyRound size={12} className="text-amber" />
                <span>{pair.from}</span>
                <ArrowRight size={12} className="text-dim" />
                <span className={pair.from === pair.to ? 'text-rose' : 'text-emerald'}>
                  {pair.to}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="meta-box-label" style={{ marginBottom: 6 }}>
          Resulting Connectors ({outcome.after.length})
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Identity</th>
                <th>Keys</th>
                <th>Token Cache</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {outcome.after.map((conn: StoredConnector, idx: number) => {
                const isOverwritten = conn.name === outcome.overwrittenConnector;
                const isSharedCache =
                  Boolean(outcome.sharedTokenCacheWith) &&
                  (conn.name === outcome.sharedTokenCacheWith ||
                    conn.name === outcome.assignedName);
                const isCleanNew =
                  outcome.ok &&
                  !hasHazard &&
                  conn.name === outcome.assignedName;
                const rowClass =
                  isOverwritten || isSharedCache
                    ? 'row-danger'
                    : isCleanNew
                      ? 'row-success'
                      : '';
                const identity = conn.email ?? conn.account ?? 'unlabelled';

                return (
                  <tr key={`${conn.name}-${conn.service}-${idx}`} className={rowClass}>
                    <td className="mono" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                      {conn.name}
                      <div style={{ fontSize: 11, fontWeight: 400 }} className="text-dim">
                        {conn.service} ({conn.source})
                      </div>
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {identity}
                    </td>
                    <td className="mono" style={{ fontSize: 11.5 }}>
                      {conn.keys.length > 0 ? conn.keys.join(', ') : 'none'}
                    </td>
                    <td className="mono" style={{ fontSize: 11.5 }}>
                      {conn.tokenCachePath ?? 'n/a'}
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          conn.pendingSignin ? 'badge-amber' : 'badge-zinc'
                        }`}
                      >
                        {conn.pendingSignin ? 'Pending Sign-In' : 'Configured'}
                      </span>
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

export default function ConnectorsLab() {
  const initialPreset = CONNECTOR_PRESETS[0];
  const [nextRowId, setNextRowId] = useState(100);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset?.id ?? '');
  const [channel, setChannel] = useState<'cli' | 'web'>(initialPreset?.attempt.channel ?? 'cli');
  const [service, setService] = useState<string>(initialPreset?.attempt.service ?? 'gmail');
  const [source, setSource] = useState<'recipe' | 'registry' | 'url'>(
    initialPreset?.attempt.source ?? 'recipe'
  );
  const [email, setEmail] = useState<string>(initialPreset?.attempt.email ?? '');
  const [account, setAccount] = useState<string>(initialPreset?.attempt.account ?? '');
  const [collidingIndex, setCollidingIndex] = useState<number | undefined>(
    initialPreset?.attempt.collidingIndex
  );
  const [existing, setExisting] = useState<StoredConnector[]>(
    initialPreset?.attempt.existing ?? []
  );
  const [keyRows, setKeyRows] = useState<KeyRow[]>(() =>
    keysRecordToRows(initialPreset?.attempt.suppliedKeys, 1)
  );

  function applyPreset(presetId: string) {
    const found = CONNECTOR_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setSelectedPresetId(found.id);
    setChannel(found.attempt.channel);
    setService(found.attempt.service);
    setSource(found.attempt.source);
    setEmail(found.attempt.email ?? '');
    setAccount(found.attempt.account ?? '');
    setCollidingIndex(found.attempt.collidingIndex);
    setExisting(found.attempt.existing);
    setKeyRows(keysRecordToRows(found.attempt.suppliedKeys, nextRowId));
    setNextRowId((prev) => prev + 20);
  }

  function addKeyRow(defaultKey = '', defaultValue = 'sk-demo-token') {
    const id = nextRowId;
    setNextRowId((prev) => prev + 1);
    setKeyRows((prev) => [...prev, { id, key: defaultKey, value: defaultValue }]);
  }

  function updateKeyRow(id: number, field: 'key' | 'value', nextVal: string) {
    setKeyRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: nextVal } : row))
    );
  }

  function removeKeyRow(id: number) {
    setKeyRows((prev) => prev.filter((row) => row.id !== id));
  }

  const baseAttempt = useMemo<Omit<AddAttempt, 'mode'>>(() => {
    const suppliedEntries = keyRows
      .map((r) => [r.key.trim(), r.value.trim()] as const)
      .filter(([k]) => k.length > 0);
    const suppliedKeys =
      suppliedEntries.length > 0 ? Object.fromEntries(suppliedEntries) : undefined;

    return {
      channel,
      service: service.trim() || 'gmail',
      source,
      email: email.trim() ? email.trim() : undefined,
      account: account.trim() ? account.trim() : undefined,
      suppliedKeys,
      collidingIndex,
      existing,
    };
  }, [channel, service, source, email, account, keyRows, collidingIndex, existing]);

  const upstreamOutcome = useMemo(
    () => simulateAddConnector({ ...baseAttempt, mode: 'upstream' }),
    [baseAttempt]
  );

  const patchedOutcome = useMemo(
    () => simulateAddConnector({ ...baseAttempt, mode: 'patched' }),
    [baseAttempt]
  );

  return (
    <div className="lab-stack">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Scenario Presets</h2>
            <p className="card-subtitle">
              Select a multi-account or registry key collision case, then edit any field below to probe custom inputs.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => applyPreset(selectedPresetId)}
          >
            <RotateCcw size={13} />
            Reset Preset
          </button>
        </div>

        <div className="preset-grid">
          {CONNECTOR_PRESETS.map((preset) => {
            const active = preset.id === selectedPresetId;
            return (
              <button
                key={preset.id}
                type="button"
                className={`preset-card ${active ? 'preset-card-active' : ''}`}
                onClick={() => applyPreset(preset.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span className="preset-title">{preset.title}</span>
                  <span className={`badge ${active ? 'badge-amber' : 'badge-zinc'}`}>
                    {preset.badge}
                  </span>
                </div>
                <span className="preset-summary">{preset.summary}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Live Add Attempt Parameters</h2>
            <p className="card-subtitle">
              Every keystroke re-evaluates both Upstream 66388f5 and the patched connector guard side by side.
            </p>
          </div>
          <div className="segmented" role="group" aria-label="Channel selector">
            <button
              type="button"
              className={`segmented-btn ${channel === 'cli' ? 'segmented-btn-active' : ''}`}
              onClick={() => setChannel('cli')}
            >
              CLI
            </button>
            <button
              type="button"
              className={`segmented-btn ${channel === 'web' ? 'segmented-btn-active' : ''}`}
              onClick={() => setChannel('web')}
            >
              Web API
            </button>
          </div>
        </div>

        <div className="field-grid">
          <div className="field">
            <label className="label" htmlFor="conn-service">
              Service Name
            </label>
            <input
              id="conn-service"
              className="input mono"
              value={service}
              onChange={(e) => setService(e.target.value)}
              placeholder="gmail"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="conn-source">
              Source Type
            </label>
            <select
              id="conn-source"
              className="select mono"
              value={source}
              onChange={(e) => setSource(e.target.value as 'recipe' | 'registry' | 'url')}
            >
              <option value="recipe">recipe</option>
              <option value="registry">registry</option>
              <option value="url">url</option>
            </select>
          </div>

          <div className="field">
            <label className="label" htmlFor="conn-email">
              Email Identity
              <span className="text-dim">optional</span>
            </label>
            <input
              id="conn-email"
              className="input mono"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="work@company.com"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="conn-account">
              Account Label
              <span className="text-dim">optional</span>
            </label>
            <input
              id="conn-account"
              className="input mono"
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              placeholder="personal or prod"
            />
          </div>
        </div>

        <div className="kv-editor">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span className="label">Supplied Registry or Custom Env Keys</span>
            <div className="pill-group">
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => addKeyRow('MCP_WEATHER_TOKEN', 'tok_live_9912')}
              >
                <Plus size={12} />
                Add MCP_WEATHER_TOKEN
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => addKeyRow('CUSTOM_API_KEY', 'sk_test_42')}
              >
                <Plus size={12} />
                Add Key
              </button>
            </div>
          </div>

          {keyRows.length === 0 ? (
            <div className="text-dim" style={{ fontSize: 12 }}>
              No supplied env keys on this attempt. Add a custom key above to test suffix-isolated env key remapping.
            </div>
          ) : (
            keyRows.map((row) => (
              <div key={row.id} className="kv-row">
                <input
                  className="input mono"
                  value={row.key}
                  onChange={(e) => updateKeyRow(row.id, 'key', e.target.value)}
                  placeholder="ENV_KEY_NAME"
                  aria-label="Environment key name"
                />
                <input
                  className="input mono"
                  value={row.value}
                  onChange={(e) => updateKeyRow(row.id, 'value', e.target.value)}
                  placeholder="secret value"
                  aria-label="Environment key value"
                />
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => removeKeyRow(row.id)}
                  aria-label="Remove env key"
                >
                  <X size={13} />
                </button>
              </div>
            ))
          )}
        </div>

        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
          <div className="label">Existing Connectors Before Add ({existing.length})</div>
          <div className="existing-strip">
            {existing.length === 0 ? (
              <span className="text-dim" style={{ fontSize: 12 }}>Empty connector store</span>
            ) : (
              existing.map((conn, idx) => (
                <div key={`${conn.name}-${conn.service}-${idx}`} className="existing-chip">
                  <span className="mono" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                    {conn.name}
                  </span>
                  <span className="text-muted mono" style={{ fontSize: 11.5 }}>
                    {conn.email ?? conn.account ?? conn.service}
                  </span>
                  {conn.keys.length > 0 && (
                    <span className="badge badge-zinc mono">{conn.keys.join(', ')}</span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <OutcomeCard
          title="Upstream 66388f5"
          variant="upstream"
          channel={channel}
          outcome={upstreamOutcome}
          siblingOk={patchedOutcome.ok}
        />
        <OutcomeCard
          title="Patched Guard"
          variant="patched"
          channel={channel}
          outcome={patchedOutcome}
          siblingOk={upstreamOutcome.ok}
        />
      </div>
    </div>
  );
}
