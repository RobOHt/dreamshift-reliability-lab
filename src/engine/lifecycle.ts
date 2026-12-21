export interface LifecycleEvent {
  tSec: number;
  source: 'demo-browser' | 'catalog-poll';
  method: 'GET' | 'POST';
  path: string;
  status: string;
  leaked: boolean;
  detail: string;
}

export interface LifecycleRunResult {
  scenario: 'welcome-demo' | 'connectors-unmount';
  mode: 'upstream' | 'patched';
  durationSec: number;
  totalRequests: number;
  leakedRequests: number;
  events: LifecycleEvent[];
  summary: string;
}

export const CAPTURED_LIVE_TRACE: {
  timestamp: string;
  phase: string;
  endpoint: string;
  note: string;
  kind: 'bug' | 'clean';
}[] = [
  {
    timestamp: '2026-12-21T18:24:18Z',
    phase: 'Welcome Demo (Upstream)',
    endpoint: 'POST /api/browser/ticket',
    note: 'ServerBrowser mounted in #/welcome demo mode without an inDemo() guard on http://localhost:5271 and fired an unguarded browser ticket request.',
    kind: 'bug',
  },
  {
    timestamp: '2026-12-21T18:24:22Z',
    phase: 'Welcome Demo (Upstream)',
    endpoint: 'POST /api/browser/ticket',
    note: 'First 4s retry timer fired automatically in demo mode; retry loop continued polling every 4s with no backing browser session.',
    kind: 'bug',
  },
  {
    timestamp: '2026-12-21T18:26:34Z',
    phase: 'Welcome Demo (Upstream)',
    endpoint: 'POST /api/browser/ticket',
    note: 'Retry loop still firing every 4s after 136s (18:24:18Z–18:26:34Z) while #/welcome demo remained open on http://localhost:5271.',
    kind: 'bug',
  },
  {
    timestamp: '2026-12-21T18:31:24Z',
    phase: 'Settings Unmount (Upstream)',
    endpoint: 'UI: Close Settings',
    note: 'Closed Settings / ConnectorCatalog while an in-flight GET /api/connectors/catalog request was unresolved; cleanup called clearTimeout(poll) without bumping seq.current.',
    kind: 'bug',
  },
  {
    timestamp: '2026-12-21T18:31:28Z',
    phase: 'Route Navigation (Upstream)',
    endpoint: 'Route: #/todos',
    note: 'Navigated to #/todos with ConnectorCatalog fully unmounted from the React tree.',
    kind: 'bug',
  },
  {
    timestamp: '2026-12-21T18:31:29Z',
    phase: 'Orphaned Poll #1 (Upstream)',
    endpoint: 'GET /api/connectors/catalog',
    note: 'Stale in-flight promise settled with n === seq.current still true and scheduled a fresh 5s poll timer; orphaned catalog poll fired while on #/todos.',
    kind: 'bug',
  },
  {
    timestamp: '2026-12-21T18:31:34Z',
    phase: 'Orphaned Poll #2 (Upstream)',
    endpoint: 'GET /api/connectors/catalog',
    note: 'Second orphaned 5s catalog poll fired from the unmounted ConnectorCatalog instance while on #/todos.',
    kind: 'bug',
  },
  {
    timestamp: '2026-12-21T18:54:47Z',
    phase: 'Patched Live Verification',
    endpoint: '#/welcome (0 browser/ticket retries)',
    note: 'Verified patched build live on http://localhost:5271: inDemo() short-circuits ServerBrowser (0 POST /api/browser/ticket requests) and seq.current++ cancels ConnectorCatalog polling on unmount.',
    kind: 'clean',
  },
];

const DEMO_RETRY_INTERVAL_SEC = 4;
const CATALOG_POLL_INTERVAL_SEC = 5;

const roundT = (t: number): number => Math.round(t * 100) / 100;

/**
 * Deterministic timeline simulator for the two live-verified web lifecycle leaks:
 * 1. `welcome-demo`: `ServerBrowser` firing `POST /api/browser/ticket` every 4s in demo mode (`web/Browser.tsx`).
 * 2. `connectors-unmount`: `useCatalogList` spawning orphaned 5s `GET /api/connectors/catalog` polls after unmount (`web/ConnectorCatalog.tsx`).
 */
export function simulateLifecycle(
  scenario: 'welcome-demo' | 'connectors-unmount',
  mode: 'upstream' | 'patched',
  durationSec: number,
  unmountAtSec?: number,
): LifecycleRunResult {
  const duration = Math.max(0, durationSec);
  const events: LifecycleEvent[] = [];

  if (scenario === 'welcome-demo') {
    if (mode === 'patched') {
      return {
        scenario,
        mode,
        durationSec: duration,
        totalRequests: 0,
        leakedRequests: 0,
        events,
        summary: `inDemo() returns early inside ServerBrowser effect: 0 POST /api/browser/ticket requests over ${duration}s.`,
      };
    }

    const activeUntil =
      unmountAtSec !== undefined ? Math.min(duration, Math.max(0, unmountAtSec)) : duration;

    for (let t = 0; t <= activeUntil + 1e-9; t += DEMO_RETRY_INTERVAL_SEC) {
      const idx = Math.round(t / DEMO_RETRY_INTERVAL_SEC);
      events.push({
        tSec: roundT(t),
        source: 'demo-browser',
        method: 'POST',
        path: '/api/browser/ticket',
        status: '401 / demo-unavailable',
        leaked: true,
        detail:
          idx === 0
            ? 'Mounted in #/welcome demo without inDemo() guard; fires ticket request and schedules 4s retry.'
            : `Unguarded 4s retry #${idx} fired while #/welcome demo remained mounted.`,
      });
    }

    return {
      scenario,
      mode,
      durationSec: duration,
      totalRequests: events.length,
      leakedRequests: events.length,
      events,
      summary: `Upstream ServerBrowser lacked inDemo() guard: ${events.length} leaked POST /api/browser/ticket request(s) on a 4s loop over ${activeUntil}s.`,
    };
  }

  // scenario === 'connectors-unmount'
  const unmountAt = unmountAtSec !== undefined ? Math.max(0, unmountAtSec) : 4;
  const mountedEnd = Math.min(duration, unmountAt);

  // Initial fetch at t=0 plus legitimate 5s polls strictly before unmount.
  events.push({
    tSec: 0,
    source: 'catalog-poll',
    method: 'GET',
    path: '/api/connectors/catalog',
    status: '200 OK',
    leaked: false,
    detail: 'Initial catalog fetch on ConnectorCatalog mount.',
  });

  for (
    let t = CATALOG_POLL_INTERVAL_SEC;
    t < unmountAt - 1e-9 && t <= mountedEnd + 1e-9;
    t += CATALOG_POLL_INTERVAL_SEC
  ) {
    events.push({
      tSec: roundT(t),
      source: 'catalog-poll',
      method: 'GET',
      path: '/api/connectors/catalog',
      status: '200 OK',
      leaked: false,
      detail: 'Legitimate 5s catalog refresh while Settings modal is still mounted.',
    });
  }

  // If still mounted at exact duration end (no unmount inside window), include boundary poll if aligned.
  if (
    unmountAt > duration + 1e-9 &&
    duration >= CATALOG_POLL_INTERVAL_SEC &&
    Math.abs(duration % CATALOG_POLL_INTERVAL_SEC) < 1e-9
  ) {
    const alreadyHasEnd = events.some((e) => Math.abs(e.tSec - duration) < 1e-9);
    if (!alreadyHasEnd) {
      events.push({
        tSec: roundT(duration),
        source: 'catalog-poll',
        method: 'GET',
        path: '/api/connectors/catalog',
        status: '200 OK',
        leaked: false,
        detail: 'Legitimate 5s catalog refresh while Settings modal is still mounted.',
      });
    }
  }

  // Post-unmount orphaned poll loop (upstream only, when unmount happens before duration ends).
  let leakedRequests = 0;
  if (mode === 'upstream' && unmountAt < duration - 1e-9) {
    let orphanCount = 0;
    for (
      let t = unmountAt + CATALOG_POLL_INTERVAL_SEC;
      t <= duration + 1e-9;
      t += CATALOG_POLL_INTERVAL_SEC
    ) {
      orphanCount += 1;
      leakedRequests += 1;
      events.push({
        tSec: roundT(t),
        source: 'catalog-poll',
        method: 'GET',
        path: '/api/connectors/catalog',
        status: '200 OK (orphaned)',
        leaked: true,
        detail: `Orphaned 5s poll #${orphanCount} fired after unmount at t=${roundT(unmountAt)}s because cleanup skipped seq.current++.`,
      });
    }
  }

  const totalRequests = events.length;
  const summary =
    mode === 'patched'
      ? `Cleanup increments seq.current++ and clears timeout at t=${roundT(unmountAt)}s: ${totalRequests} mounted fetch(es), 0 leaked requests over ${duration}s.`
      : leakedRequests > 0
        ? `Upstream cleanup skipped seq.current++ at t=${roundT(unmountAt)}s: in-flight response re-armed the 5s timer, causing ${leakedRequests} orphaned GET /api/connectors/catalog poll(s).`
        : `No orphaned polls fired within ${duration}s (unmount at t=${roundT(unmountAt)}s).`;

  return {
    scenario,
    mode,
    durationSec: duration,
    totalRequests,
    leakedRequests,
    events,
    summary,
  };
}
