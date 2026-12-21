import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Radio,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  CAPTURED_LIVE_TRACE,
  simulateLifecycle,
  type LifecycleEvent,
  type LifecycleRunResult,
} from '../engine/lifecycle';

type ScenarioId = 'welcome-demo' | 'connectors-unmount';

function TimelineStrip({
  result,
  unmountAtSec,
}: {
  result: LifecycleRunResult;
  unmountAtSec: number;
}) {
  const width = 520;
  const height = 74;
  const padX = 18;
  const usableW = width - padX * 2;
  const maxT = Math.max(1, result.durationSec);
  const unmountX = padX + (Math.min(unmountAtSec, maxT) / maxT) * usableW;

  return (
    <div className="timeline-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height="74"
        role="img"
        aria-label={`${result.mode} request timeline over ${result.durationSec} seconds`}
      >
        <line
          x1={padX}
          y1={36}
          x2={width - padX}
          y2={36}
          stroke="#262b3b"
          strokeWidth={2}
          strokeLinecap="round"
        />

        {result.scenario === 'connectors-unmount' && (
          <g>
            <line
              x1={unmountX}
              y1={10}
              x2={unmountX}
              y2={56}
              stroke="#f59e0b"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            <text
              x={Math.min(unmountX + 4, width - 82)}
              y={16}
              fill="#fbbf24"
              fontSize="10"
              fontFamily="var(--font-mono)"
            >
              unmount {unmountAtSec}s
            </text>
          </g>
        )}

        {result.events.map((ev: LifecycleEvent, idx: number) => {
          const ratio = Math.min(1, Math.max(0, ev.tSec / maxT));
          const cx = padX + ratio * usableW;
          const cy = ev.leaked ? 30 + (idx % 2) * 12 : 36;
          return (
            <circle
              key={`${ev.tSec}-${ev.path}-${idx}`}
              cx={cx}
              cy={cy}
              r={ev.leaked ? 4.5 : 4}
              fill={ev.leaked ? '#f43f5e' : '#10b981'}
              fillOpacity={0.9}
              stroke="#090b12"
              strokeWidth={1.2}
            >
              <title>
                {`${ev.tSec}s ${ev.method} ${ev.path} (${ev.status}) ${ev.detail}`}
              </title>
            </circle>
          );
        })}

        <text
          x={padX}
          y={68}
          fill="#6b7280"
          fontSize="10"
          fontFamily="var(--font-mono)"
        >
          0s
        </text>
        <text
          x={width / 2}
          y={68}
          textAnchor="middle"
          fill="#6b7280"
          fontSize="10"
          fontFamily="var(--font-mono)"
        >
          {Math.round(result.durationSec / 2)}s
        </text>
        <text
          x={width - padX}
          y={68}
          textAnchor="end"
          fill="#6b7280"
          fontSize="10"
          fontFamily="var(--font-mono)"
        >
          {result.durationSec}s
        </text>
      </svg>
    </div>
  );
}

function LifecycleCard({
  title,
  variant,
  result,
  unmountAtSec,
}: {
  title: string;
  variant: 'upstream' | 'patched';
  result: LifecycleRunResult;
  unmountAtSec: number;
}) {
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
          <p className="card-subtitle">{result.summary}</p>
        </div>
        <div className="pill-group">
          <span className="badge badge-zinc mono num">
            {result.totalRequests} req
          </span>
          <span
            className={`badge mono num ${
              result.leakedRequests > 0 ? 'badge-rose' : 'badge-emerald'
            }`}
          >
            {result.leakedRequests} leaked
          </span>
        </div>
      </div>

      <TimelineStrip result={result} unmountAtSec={unmountAtSec} />

      <div className="event-scroll">
        {result.events.length === 0 ? (
          <div style={{ padding: 14 }} className="text-emerald mono">
            0 requests fired during this {result.durationSec}s window.
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Endpoint</th>
                <th>Source</th>
                <th>Status</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {result.events.map((ev, idx) => (
                <tr
                  key={`${ev.tSec}-${ev.path}-${idx}`}
                  className={ev.leaked ? 'row-danger' : ''}
                >
                  <td className="mono num" style={{ whiteSpace: 'nowrap' }}>
                    +{ev.tSec}s
                  </td>
                  <td className="mono" style={{ fontSize: 11.5 }}>
                    <span className={ev.method === 'POST' ? 'text-amber' : 'text-sky'}>
                      {ev.method}
                    </span>{' '}
                    {ev.path}
                  </td>
                  <td className="mono text-muted" style={{ fontSize: 11.5 }}>
                    {ev.source}
                  </td>
                  <td>
                    <span
                      className={`badge mono ${
                        ev.leaked ? 'badge-rose' : 'badge-emerald'
                      }`}
                    >
                      {ev.leaked ? 'LEAK' : ev.status}
                    </span>
                  </td>
                  <td style={{ fontSize: 12 }} className="text-muted">
                    {ev.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default function LifecycleLab() {
  const [scenario, setScenario] = useState<ScenarioId>('welcome-demo');
  const [durationSec, setDurationSec] = useState<number>(60);
  const [unmountAtSec, setUnmountAtSec] = useState<number>(4);

  const effectiveUnmount = Math.min(unmountAtSec, Math.max(1, durationSec - 1));

  const passUnmount = scenario === 'connectors-unmount' ? effectiveUnmount : undefined;

  const upstreamResult = useMemo(
    () => simulateLifecycle(scenario, 'upstream', durationSec, passUnmount),
    [scenario, durationSec, passUnmount]
  );

  const patchedResult = useMemo(
    () => simulateLifecycle(scenario, 'patched', durationSec, passUnmount),
    [scenario, durationSec, passUnmount]
  );

  return (
    <div className="lab-stack">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Activity size={15} className="text-amber" />
              Web Client Lifecycle Leak Simulator
            </h2>
            <p className="card-subtitle">
              Switch between the onboarding welcome route and a Settings to Todos navigation to inspect leaked background traffic.
            </p>
          </div>
          <div className="segmented" role="group" aria-label="Lifecycle scenario">
            <button
              type="button"
              className={`segmented-btn ${
                scenario === 'welcome-demo' ? 'segmented-btn-active' : ''
              }`}
              onClick={() => setScenario('welcome-demo')}
            >
              #/welcome Demo Tour
            </button>
            <button
              type="button"
              className={`segmented-btn ${
                scenario === 'connectors-unmount' ? 'segmented-btn-active' : ''
              }`}
              onClick={() => setScenario('connectors-unmount')}
            >
              Settings -&gt; Connectors -&gt; #/todos Unmount
            </button>
          </div>
        </div>

        <div className="grid-2">
          <div className="card-elevated">
            <div className="slider-header" style={{ marginBottom: 8 }}>
              <span className="label">
                <Clock size={13} className="text-amber" />
                Observation Window
              </span>
              <span className="badge badge-amber mono num">{durationSec}s</span>
            </div>
            <input
              type="range"
              min={10}
              max={120}
              step={5}
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value))}
              className="range-input"
              aria-label="Observation duration in seconds"
            />
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                marginTop: 6,
                fontSize: 11,
              }}
              className="mono text-dim num"
            >
              <span>10s</span>
              <span>60s</span>
              <span>120s</span>
            </div>
          </div>

          <div className="card-elevated">
            <div className="slider-header" style={{ marginBottom: 8 }}>
              <span className="label">
                <Radio size={13} className="text-amber" />
                Route Unmount Time
              </span>
              <span className="badge badge-zinc mono num">
                {scenario === 'connectors-unmount'
                  ? `t = ${effectiveUnmount}s`
                  : 'Connectors unmount only'}
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={15}
              step={1}
              value={unmountAtSec}
              disabled={scenario !== 'connectors-unmount'}
              onChange={(e) => setUnmountAtSec(Number(e.target.value))}
              className="range-input"
              aria-label="Unmount time in seconds"
            />
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                marginTop: 6,
                fontSize: 11,
              }}
              className="mono text-dim num"
            >
              <span>1s</span>
              <span>8s</span>
              <span>15s</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <LifecycleCard
          title="Upstream 66388f5"
          variant="upstream"
          result={upstreamResult}
          unmountAtSec={effectiveUnmount}
        />
        <LifecycleCard
          title="Patched Web Bundle"
          variant="patched"
          result={patchedResult}
          unmountAtSec={effectiveUnmount}
        />
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              Live Capture Log (http://localhost:5271 @ 66388f5 vs patched build)
            </h2>
            <p className="card-subtitle">
              Observed HTTP traffic recorded against a running Dreamshift instance before and after applying patch 04.
            </p>
          </div>
          <span className="badge badge-zinc mono num">
            {CAPTURED_LIVE_TRACE.length} captured entries
          </span>
        </div>

        <div className="trace-list">
          {CAPTURED_LIVE_TRACE.map((entry, idx) => {
            const isBug = entry.kind === 'bug';
            return (
              <div
                key={`${entry.timestamp}-${idx}`}
                className={`trace-row ${isBug ? 'trace-row-bug' : 'trace-row-clean'}`}
              >
                <span className="mono num text-muted" style={{ fontSize: 12 }}>
                  {entry.timestamp}
                </span>
                <span className={`badge ${isBug ? 'badge-rose' : 'badge-emerald'}`}>
                  {isBug ? <AlertTriangle size={11} /> : <CheckCircle2 size={11} />}
                  {entry.phase}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div
                    className="mono"
                    style={{
                      fontSize: 12.5,
                      color: 'var(--text-primary)',
                      wordBreak: 'break-all',
                    }}
                  >
                    {entry.endpoint}
                  </div>
                  <div className="text-muted" style={{ fontSize: 12, marginTop: 2 }}>
                    {entry.note}
                  </div>
                </div>
                <span className={`badge ${isBug ? 'badge-rose' : 'badge-emerald'}`}>
                  {isBug ? 'Leaked' : 'Clean'}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
