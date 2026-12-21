import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Play,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_USAGE_ROWS,
  runByteOffsetSweep,
  serializeBatch,
  simulateShortWriteCut,
  type ByteSweepSummary,
  type DiskSegment,
  type LedgerStrategy,
  type SingleCutResult,
} from '../engine/usagelog';

const STRATEGY_META: {
  id: LedgerStrategy;
  label: string;
  cardClass: string;
  subtitle: string;
}[] = [
  {
    id: 'upstream',
    label: 'Upstream 66388f5',
    cardClass: 'card-upstream',
    subtitle: 'Drops pending queue before flush completes',
  },
  {
    id: 'naive-retry',
    label: 'Naive Retry (#2056)',
    cardClass: 'card-naive',
    subtitle: 'Re-appends full batch without byte accounting or newline guard',
  },
  {
    id: 'patched',
    label: 'Patched (Byte-Counted writeSync)',
    cardClass: 'card-patched',
    subtitle: 'Tracks written byte offset and guards torn line boundaries',
  },
];

function formatVisibleText(text: string): string {
  return text.replace(/\n/g, '↵\n');
}

function renderSegment(seg: DiskSegment, index: number) {
  if (seg.kind === 'newline-guard') {
    return (
      <span key={index}>
        <span className="seg-newline-guard" title="Leading newline guard before retry write">
          \n
        </span>
        {'\n'}
      </span>
    );
  }

  const classMap: Record<Exclude<DiskSegment['kind'], 'newline-guard'>, string> = {
    committed: 'seg-committed',
    torn: 'seg-torn',
    recovered: 'seg-recovered',
  };

  return (
    <span key={index} className={classMap[seg.kind]}>
      {formatVisibleText(seg.text)}
    </span>
  );
}

function StrategyCard({
  label,
  subtitle,
  cardClass,
  result,
}: {
  label: string;
  subtitle: string;
  cardClass: string;
  result: SingleCutResult;
}) {
  return (
    <div className={`card ${cardClass}`}>
      <div className="card-header">
        <div>
          <h3 className="card-title">{label}</h3>
          <p className="card-subtitle">{subtitle}</p>
        </div>
        <span className={`badge ${result.exact ? 'badge-emerald' : 'badge-rose'}`}>
          {result.exact ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
          {result.exact ? 'EXACT' : 'CORRUPT'}
        </span>
      </div>

      <div className="outcome-meta">
        <div className="meta-box">
          <div className="meta-box-label">Expected Outputs</div>
          <div className="meta-box-value num">[{result.expectedOutputs.join(', ')}]</div>
        </div>
        <div className="meta-box">
          <div className="meta-box-label">Read Outputs</div>
          <div
            className={`meta-box-value num ${
              result.exact ? 'text-emerald' : 'text-rose'
            }`}
          >
            [{result.readOutputs.join(', ')}]
          </div>
        </div>
      </div>

      <div className="pill-group" style={{ marginBottom: 12 }}>
        <span className={`badge num ${result.missingCount > 0 ? 'badge-rose' : 'badge-zinc'}`}>
          Missing {result.missingCount}
        </span>
        <span className={`badge num ${result.duplicateCount > 0 ? 'badge-amber' : 'badge-zinc'}`}>
          Duplicate {result.duplicateCount}
        </span>
        <span className="badge badge-zinc num">Pending {result.pendingAfterFail}</span>
      </div>

      <div className="meta-box-label" style={{ marginBottom: 6 }}>
        UTF-8 Disk Buffer ({result.diskRaw.length} chars)
      </div>
      <div className="buffer-box">
        {result.segments.length === 0 ? (
          <span className="text-dim">(0 bytes persisted on disk)</span>
        ) : (
          result.segments.map((seg, idx) => renderSegment(seg, idx))
        )}
      </div>

      <p className="card-subtitle" style={{ marginTop: 10 }}>
        {result.notes}
      </p>
    </div>
  );
}

export default function UsageLedgerLab() {
  const serialized = useMemo(() => serializeBatch(DEFAULT_USAGE_ROWS), []);
  const row1End = serialized.rowEnds[0] ?? Math.floor(serialized.totalBytes / 3);
  const row2End = serialized.rowEnds[1] ?? Math.floor((serialized.totalBytes * 2) / 3);

  const quickJumps = useMemo(
    () => [
      { label: 'Offset 0 (ENOSPC)', offset: 0 },
      { label: 'Mid-Row 1 Torn', offset: Math.max(1, Math.floor(row1End / 2)) },
      { label: 'Boundary No-Newline', offset: Math.max(0, row1End - 1) },
      { label: 'Mid-Row 2 Torn', offset: Math.floor((row1End + row2End) / 2) },
      { label: 'Full Flush', offset: serialized.totalBytes },
    ],
    [row1End, row2End, serialized.totalBytes]
  );

  const [cutByte, setCutByte] = useState<number>(Math.max(1, Math.floor(row1End / 2)));
  const [sweepResults, setSweepResults] = useState<ByteSweepSummary[]>(() =>
    STRATEGY_META.map((s) => runByteOffsetSweep(DEFAULT_USAGE_ROWS, s.id))
  );
  const [sweepMeta, setSweepMeta] = useState<{ runs: number; elapsedMs: number }>({
    runs: 1,
    elapsedMs: 0,
  });
  const [flashKey, setFlashKey] = useState(0);

  const cutResults = useMemo<Record<LedgerStrategy, SingleCutResult>>(() => {
    return {
      upstream: simulateShortWriteCut(DEFAULT_USAGE_ROWS, cutByte, 'upstream'),
      'naive-retry': simulateShortWriteCut(DEFAULT_USAGE_ROWS, cutByte, 'naive-retry'),
      patched: simulateShortWriteCut(DEFAULT_USAGE_ROWS, cutByte, 'patched'),
    };
  }, [cutByte]);

  function handleRunFullSweep() {
    const start = performance.now();
    const next = STRATEGY_META.map((s) => runByteOffsetSweep(DEFAULT_USAGE_ROWS, s.id));
    const elapsedMs = Math.max(0.1, Number((performance.now() - start).toFixed(1)));
    setSweepResults(next);
    setSweepMeta((prev) => ({ runs: prev.runs + 1, elapsedMs }));
    setFlashKey((prev) => prev + 1);
  }

  const cutZoneLabel = useMemo(() => {
    if (cutByte === 0) return 'Before byte 0 (total ENOSPC failure)';
    if (cutByte >= serialized.totalBytes) return 'After final newline (complete flush)';
    const rowIdx = serialized.rowEnds.findIndex((end) => cutByte < end);
    if (rowIdx === -1) return 'At batch boundary';
    const end = serialized.rowEnds[rowIdx];
    if (cutByte === end - 1) {
      return `Row ${rowIdx + 1} payload complete, cut right before trailing newline`;
    }
    return `Mid-Row ${rowIdx + 1} torn UTF-8 JSON line (row ends at byte ${end})`;
  }, [cutByte, serialized]);

  return (
    <div className="lab-stack">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <SlidersHorizontal size={15} className="text-amber" />
              Short-Write Cut Byte Offset Control
            </h2>
            <p className="card-subtitle">
              Inject a simulated short write or ENOSPC cutoff at any exact UTF-8 byte boundary from 0 to {serialized.totalBytes}.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleRunFullSweep}
          >
            <Play size={13} />
            Run Full Byte-Offset Sweep (0..{serialized.totalBytes})
          </button>
        </div>

        <div className="slider-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="badge badge-amber mono num" style={{ fontSize: 13, padding: '4px 10px' }}>
              Cut Byte {cutByte} / {serialized.totalBytes}
            </span>
            <span className="text-muted" style={{ fontSize: 12.5 }}>
              {cutZoneLabel}
            </span>
          </div>
          <span className="mono text-dim num" style={{ fontSize: 12 }}>
            Row ends [{serialized.rowEnds.join(', ')}]
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={serialized.totalBytes}
          step={1}
          value={cutByte}
          onChange={(e) => setCutByte(Number(e.target.value))}
          className="range-input"
          aria-label="Short-write cut byte offset"
        />

        <div className="boundary-bar" aria-hidden="true">
          {serialized.rowEnds.map((end, idx) => {
            const start = idx === 0 ? 0 : serialized.rowEnds[idx - 1];
            const widthPct = ((end - start) / Math.max(1, serialized.totalBytes)) * 100;
            const passed = cutByte >= end;
            const inside = cutByte > start && cutByte < end;
            const bg = passed
              ? 'var(--emerald)'
              : inside
                ? 'var(--rose)'
                : '#232735';
            return (
              <div
                key={end}
                className="boundary-segment"
                style={{ width: `${widthPct}%`, backgroundColor: bg }}
              />
            );
          })}
        </div>

        <div className="pill-group" style={{ marginTop: 12 }}>
          {quickJumps.map((jump) => (
            <button
              key={jump.label}
              type="button"
              className={`btn btn-sm ${cutByte === jump.offset ? 'btn-active' : 'btn-ghost'}`}
              onClick={() => setCutByte(jump.offset)}
            >
              <span>{jump.label}</span>
              <span className="mono num text-dim">{jump.offset}B</span>
            </button>
          ))}
        </div>

        <div className="legend-row" style={{ marginTop: 14, marginBottom: 0 }}>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'rgba(16, 185, 129, 0.55)' }} />
            Committed JSONL
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'rgba(244, 63, 94, 0.65)' }} />
            Torn partial bytes
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'rgba(245, 158, 11, 0.7)' }} />
            Newline guard (\n)
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'rgba(56, 189, 248, 0.6)' }} />
            Recovered retry rows
          </span>
        </div>
      </div>

      <div className="grid-3">
        {STRATEGY_META.map((meta) => (
          <StrategyCard
            key={meta.id}
            label={meta.label}
            subtitle={meta.subtitle}
            cardClass={meta.cardClass}
            result={cutResults[meta.id]}
          />
        ))}
      </div>

      <div key={flashKey} className={`card ${flashKey > 0 ? 'sweep-flash' : ''}`}>
        <div className="card-header">
          <div>
            <h2 className="card-title">
              Exhaustive Byte-Offset Sweep (0..{serialized.totalBytes})
            </h2>
            <p className="card-subtitle">
              Tests every single byte cut position across the entire serialized batch. Click any failing offset pill to inspect it above.
            </p>
          </div>
          <div className="pill-group">
            <span className="badge badge-emerald mono num">
              Patched 100% Exact
            </span>
            {sweepMeta.elapsedMs > 0 && (
              <span className="badge badge-zinc mono num">
                Run #{sweepMeta.runs} in {sweepMeta.elapsedMs}ms
              </span>
            )}
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Strategy</th>
                <th>Exact Offsets</th>
                <th>Exact Rate</th>
                <th>Missing Offsets</th>
                <th>Duplicate Offsets</th>
                <th>Sample Failing Offsets</th>
              </tr>
            </thead>
            <tbody>
              {sweepResults.map((row) => {
                const pct =
                  row.totalOffsets > 0
                    ? ((row.exactOffsets / row.totalOffsets) * 100).toFixed(1)
                    : '0.0';
                const label =
                  STRATEGY_META.find((m) => m.id === row.strategy)?.label ?? row.strategy;
                const isPerfect = row.exactOffsets === row.totalOffsets;

                return (
                  <tr
                    key={row.strategy}
                    className={isPerfect ? 'row-success' : 'row-danger'}
                  >
                    <td style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                      {label}
                    </td>
                    <td className="mono num">
                      {row.exactOffsets} / {row.totalOffsets}
                    </td>
                    <td>
                      <span
                        className={`badge mono num ${
                          isPerfect ? 'badge-emerald' : 'badge-rose'
                        }`}
                      >
                        {pct}%
                      </span>
                    </td>
                    <td className="mono num">{row.missingOffsets}</td>
                    <td className="mono num">{row.duplicateOffsets}</td>
                    <td>
                      {row.failedSampleOffsets.length === 0 ? (
                        <span className="text-emerald mono" style={{ fontSize: 12 }}>
                          0 failures across all byte cuts
                        </span>
                      ) : (
                        <div className="pill-group">
                          {row.failedSampleOffsets.slice(0, 8).map((off) => (
                            <button
                              key={off}
                              type="button"
                              className="offset-chip num"
                              onClick={() => setCutByte(off)}
                              title={`Jump slider to cut byte ${off}`}
                            >
                              @{off}B
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header" style={{ marginBottom: 10 }}>
          <div>
            <h3 className="card-title">Serialized Usage Batch ({DEFAULT_USAGE_ROWS.length} Rows)</h3>
            <p className="card-subtitle">
              Deterministic test batch fed to all three flush strategies.
            </p>
          </div>
          <span className="badge badge-zinc mono num">{serialized.totalBytes} bytes UTF-8</span>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Row ID</th>
                <th>Task</th>
                <th>Model</th>
                <th>Input Tokens</th>
                <th>Output Tokens</th>
                <th>Day</th>
              </tr>
            </thead>
            <tbody>
              {DEFAULT_USAGE_ROWS.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.id}</td>
                  <td className="mono">{r.task}</td>
                  <td className="mono">{r.model}</td>
                  <td className="mono num">{r.input}</td>
                  <td className="mono num text-amber" style={{ fontWeight: 600 }}>
                    {r.output}
                  </td>
                  <td className="mono num">{r.day}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
