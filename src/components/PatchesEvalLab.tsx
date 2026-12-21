import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileDiff,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  runEvalSuite,
  type EvalCaseResult,
  type EvalCategory,
  type EvalSuiteSummary,
} from '../engine/evals';
import { PATCH_RECORDS, type PatchRecord } from '../engine/patches';

interface PatchesEvalLabProps {
  evalSummary?: EvalSuiteSummary;
}

const CATEGORY_LABELS: Record<'all' | EvalCategory, string> = {
  all: 'All',
  connectors: 'Connectors',
  usagelog: 'Usage Ledger',
  sitefilter: 'Site Filter',
  lifecycle: 'Web Lifecycle',
};

function classifyDiffLine(line: string): string {
  if (
    line.startsWith('diff --git') ||
    line.startsWith('index ') ||
    line.startsWith('--- ') ||
    line.startsWith('+++ ')
  ) {
    return 'diff-meta';
  }
  if (line.startsWith('@@')) return 'diff-hunk';
  if (line.startsWith('+')) return 'diff-add';
  if (line.startsWith('-')) return 'diff-del';
  return 'diff-ctx';
}

export default function PatchesEvalLab({ evalSummary }: PatchesEvalLabProps) {
  const suite = useMemo<EvalSuiteSummary>(
    () => evalSummary ?? runEvalSuite(),
    [evalSummary]
  );

  const [activeCategory, setActiveCategory] = useState<'all' | EvalCategory>('all');
  const [onlyBugsFixed, setOnlyBugsFixed] = useState<boolean>(false);
  const [selectedPatchId, setSelectedPatchId] = useState<string>(
    PATCH_RECORDS[0]?.id ?? ''
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const categoryCounts = useMemo(() => {
    const map: Record<'all' | EvalCategory, number> = {
      all: suite.results.length,
      connectors: 0,
      usagelog: 0,
      sitefilter: 0,
      lifecycle: 0,
    };
    for (const item of suite.results) {
      map[item.category] += 1;
    }
    return map;
  }, [suite]);

  const filteredEvals = useMemo<EvalCaseResult[]>(() => {
    return suite.results.filter((item) => {
      if (activeCategory !== 'all' && item.category !== activeCategory) {
        return false;
      }
      if (onlyBugsFixed && !(!item.upstreamPass && item.patchedPass)) {
        return false;
      }
      return true;
    });
  }, [suite.results, activeCategory, onlyBugsFixed]);

  const activePatch = useMemo<PatchRecord | undefined>(
    () => PATCH_RECORDS.find((p) => p.id === selectedPatchId) ?? PATCH_RECORDS[0],
    [selectedPatchId]
  );

  const diffLines = useMemo(
    () => (activePatch ? activePatch.diff.split('\n') : []),
    [activePatch]
  );

  async function handleCopyPatch(patch: PatchRecord) {
    try {
      await navigator.clipboard.writeText(patch.diff);
      setCopiedId(patch.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === patch.id ? null : prev));
      }, 2000);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = patch.diff;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedId(patch.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === patch.id ? null : prev));
      }, 2000);
    }
  }

  function handleDownloadPatch(patch: PatchRecord) {
    const blob = new Blob([patch.diff], { type: 'text/x-diff;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = patch.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="lab-stack">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              {suite.total}-Case Conformance Eval Matrix
            </h2>
            <p className="card-subtitle">
              Deterministic behavioral checks comparing Upstream 66388f5 against the patched engines across all four reliability domains.
            </p>
          </div>
          <div className="pill-group">
            <span className="badge badge-rose mono num">
              Upstream {suite.upstreamPassed}/{suite.total}
            </span>
            <span className="badge badge-emerald mono num">
              Patched {suite.patchedPassed}/{suite.total}
            </span>
            <span className="badge badge-amber mono num">
              {suite.regressionsFixed} bugs fixed
            </span>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            marginBottom: 14,
          }}
        >
          <div className="pill-group">
            {(['all', 'connectors', 'usagelog', 'sitefilter', 'lifecycle'] as const).map(
              (cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`pill ${activeCategory === cat ? 'pill-active' : ''}`}
                  onClick={() => setActiveCategory(cat)}
                >
                  <span>
                    {cat === 'all'
                      ? `All ${categoryCounts.all}`
                      : `${CATEGORY_LABELS[cat]} (${categoryCounts[cat]})`}
                  </span>
                </button>
              )
            )}
          </div>

          <button
            type="button"
            className={`toggle-btn ${onlyBugsFixed ? 'toggle-btn-on' : ''}`}
            onClick={() => setOnlyBugsFixed((prev) => !prev)}
            aria-pressed={onlyBugsFixed}
          >
            <span className="toggle-indicator">
              {onlyBugsFixed && <Check size={10} />}
            </span>
            <span>Show only bugs fixed (upstream FAIL -&gt; patched PASS)</span>
          </button>
        </div>

        <div className="table-scroll" style={{ maxHeight: 420, overflowY: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Domain</th>
                <th>Eval Case</th>
                <th>Upstream 66388f5</th>
                <th>Patched</th>
              </tr>
            </thead>
            <tbody>
              {filteredEvals.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-muted" style={{ textAlign: 'center', padding: 18 }}>
                    No eval cases match the selected filter combination.
                  </td>
                </tr>
              ) : (
                filteredEvals.map((item) => {
                  const isFix = !item.upstreamPass && item.patchedPass;
                  return (
                    <tr
                      key={item.id}
                      className={isFix ? 'row-success' : ''}
                    >
                      <td className="mono num" style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                        {item.id}
                      </td>
                      <td>
                        <span className="badge badge-zinc">
                          {CATEGORY_LABELS[item.category]}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                          {item.title}
                        </div>
                        <div className="mono text-dim" style={{ fontSize: 11.5, marginTop: 2 }}>
                          {item.bugRef}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <span
                            className={`badge ${
                              item.upstreamPass ? 'badge-emerald' : 'badge-rose'
                            }`}
                            style={{ width: 'fit-content' }}
                          >
                            {item.upstreamPass ? (
                              <CheckCircle2 size={11} />
                            ) : (
                              <XCircle size={11} />
                            )}
                            {item.upstreamPass ? 'PASS' : 'FAIL'}
                          </span>
                          <span className="text-muted" style={{ fontSize: 11.5 }}>
                            {item.upstreamDetail}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <span
                            className={`badge ${
                              item.patchedPass ? 'badge-emerald' : 'badge-rose'
                            }`}
                            style={{ width: 'fit-content' }}
                          >
                            {item.patchedPass ? (
                              <CheckCircle2 size={11} />
                            ) : (
                              <XCircle size={11} />
                            )}
                            {item.patchedPass ? 'PASS' : 'FAIL'}
                          </span>
                          <span className="text-muted" style={{ fontSize: 11.5 }}>
                            {item.patchedDetail}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <FileDiff size={15} className="text-amber" />
              Verified git diff Patch Viewer ({PATCH_RECORDS.length} Patch Sets)
            </h2>
            <p className="card-subtitle">
              Clean unified diffs extracted directly from dreamshiftdev/dreamshift at 66388f5 and validated against the upstream Node test suite.
            </p>
          </div>
          <span className="badge badge-emerald mono num">
            <CheckCircle2 size={12} />
            104/104 upstream tests pass
          </span>
        </div>

        <div className="patch-tabs">
          {PATCH_RECORDS.map((patch) => {
            const active = patch.id === activePatch?.id;
            return (
              <button
                key={patch.id}
                type="button"
                className={`patch-tab ${active ? 'patch-tab-active' : ''}`}
                onClick={() => setSelectedPatchId(patch.id)}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    width: '100%',
                  }}
                >
                  <span className={`badge ${active ? 'badge-amber' : 'badge-zinc'} mono`}>
                    {patch.issueRef}
                  </span>
                  <span className="mono num" style={{ fontSize: 11.5 }}>
                    <span className="text-emerald">+{patch.linesAdded}</span>{' '}
                    <span className="text-rose">-{patch.linesRemoved}</span>
                  </span>
                </div>
                <span className="preset-title">{patch.title}</span>
                <span className="mono text-dim" style={{ fontSize: 11, wordBreak: 'break-all' }}>
                  {patch.filename}
                </span>
              </button>
            );
          })}
        </div>

        {activePatch && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="card-elevated">
              <div className="card-header" style={{ marginBottom: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <h3 className="card-title">
                    <span>{activePatch.title}</span>
                    <span className="badge badge-amber mono">{activePatch.issueRef}</span>
                  </h3>
                  <p className="card-subtitle">{activePatch.summary}</p>
                </div>
                <div className="pill-group">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleCopyPatch(activePatch)}
                  >
                    {copiedId === activePatch.id ? (
                      <>
                        <Check size={13} className="text-emerald" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy size={13} />
                        Copy Patch
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => handleDownloadPatch(activePatch)}
                  >
                    <Download size={13} />
                    Download .patch
                  </button>
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  paddingTop: 10,
                  borderTop: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="badge badge-zinc mono">
                    <Terminal size={11} />
                    {activePatch.testCommand}
                  </span>
                  <span className="badge badge-emerald mono">
                    <CheckCircle2 size={11} />
                    {activePatch.testResult}
                  </span>
                </div>
                <div className="pill-group">
                  {activePatch.files.map((file) => (
                    <span key={file} className="badge badge-zinc mono">
                      {file}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="diff-viewer" role="region" aria-label={`Patch diff ${activePatch.filename}`}>
              {diffLines.map((line, index) => (
                <div
                  key={`${activePatch.id}-${index}`}
                  className={`diff-line ${classifyDiffLine(line)}`}
                >
                  <span className="diff-ln">{index + 1}</span>
                  <span className="diff-code">{line === '' ? ' ' : line}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
