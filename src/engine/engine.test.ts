import { describe, expect, it } from 'vitest';
import {
  accountKey,
  CONNECTOR_PRESETS,
  serviceKey,
  simulateAddConnector,
} from './connectors';
import {
  DEFAULT_USAGE_ROWS,
  runByteOffsetSweep,
  serializeBatch,
  simulateShortWriteCut,
  type UsageBatchRow,
} from './usagelog';
import {
  auditHosts,
  bareHost,
  blockedSite,
  normSite,
  SAMPLE_COOKIES,
  SAMPLE_HOSTS,
  siteloginsSiteOf,
  siteOfFilter,
  sitesOf,
} from './sitefilter';
import { CAPTURED_LIVE_TRACE, simulateLifecycle } from './lifecycle';
import { PATCH_RECORDS } from './patches';
import { runEvalSuite } from './evals';

describe('connectors engine (#6162 & #6164 residuals)', () => {
  it('provides at least 5 realistic presets covering bugs and invariants', () => {
    expect(CONNECTOR_PRESETS.length).toBeGreaterThanOrEqual(5);
    const ids = new Set(CONNECTOR_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(CONNECTOR_PRESETS.length);
  });

  it('reproduces and fixes CLI ms365 silent email overwrite + shared token cache', () => {
    const preset = CONNECTOR_PRESETS.find((p) => p.id === 'cli-ms365-overwrite');
    expect(preset).toBeDefined();

    const up = simulateAddConnector({ ...preset!.attempt, mode: 'upstream' });
    expect(up.ok).toBe(true);
    expect(up.overwrittenConnector).toBe('ms365');
    expect(up.sharedTokenCacheWith).toBe('ms365');
    expect(up.after.find((c) => c.name === 'ms365')?.email).toBe('bob@example.com');

    const pa = simulateAddConnector({ ...preset!.attempt, mode: 'patched' });
    expect(pa.ok).toBe(false);
    expect(pa.status).toBe(409);
    expect(pa.overwrittenConnector).toBeUndefined();
    expect(pa.sharedTokenCacheWith).toBeUndefined();
    expect(pa.missingAccount).toEqual(['ms365']);
    expect(pa.after.find((c) => c.name === 'ms365')?.email).toBe('alice@example.com');
  });

  it('reproduces and fixes Web Connect pending ms365 email takeover', () => {
    const preset = CONNECTOR_PRESETS.find((p) => p.id === 'web-ms365-pending-overwrite');
    expect(preset).toBeDefined();

    const up = simulateAddConnector({ ...preset!.attempt, mode: 'upstream' });
    expect(up.ok).toBe(true);
    expect(up.overwrittenConnector).toBe('ms365');

    const pa = simulateAddConnector({ ...preset!.attempt, mode: 'patched' });
    expect(pa.ok).toBe(false);
    expect(pa.status).toBe(400);
    expect(pa.missingAccount).toEqual(['ms365']);
    expect(pa.after[0].email).toBe('alice@example.com');
  });

  it('maps colliding registry keys in patched mode and reproduces 400 in upstream mode', () => {
    expect(
      accountKey('MCP_WEATHER_TOKEN', ['MCP_WEATHER_2_TOKEN'], undefined, 'weather-2', 'upstream'),
    ).toBe('MCP_WEATHER_TOKEN');
    expect(
      accountKey('MCP_WEATHER_TOKEN', ['MCP_WEATHER_2_TOKEN'], undefined, 'weather-2', 'patched'),
    ).toBe('MCP_WEATHER_2_TOKEN');
    expect(serviceKey('MCP_WEATHER_2_TOKEN', undefined, 'weather-2', 'upstream')).toBe(
      'MCP_WEATHER_2_TOKEN',
    );
    expect(serviceKey('MCP_WEATHER_2_TOKEN', undefined, 'weather-2', 'patched')).toBe(
      'MCP_WEATHER_TOKEN',
    );

    const preset = CONNECTOR_PRESETS.find((p) => p.id === 'web-registry-weather-2');
    expect(preset).toBeDefined();

    const up = simulateAddConnector({ ...preset!.attempt, mode: 'upstream' });
    expect(up.ok).toBe(false);
    expect(up.status).toBe(400);

    const pa = simulateAddConnector({ ...preset!.attempt, mode: 'patched' });
    expect(pa.ok).toBe(true);
    expect(pa.status).toBe(200);
    expect(pa.assignedName).toBe('weather-2');
    expect(pa.storedKeys).toEqual(['MCP_WEATHER_2_TOKEN']);
    expect(pa.mappedKeys).toEqual([{ from: 'MCP_WEATHER_TOKEN', to: 'MCP_WEATHER_2_TOKEN' }]);
  });

  it('keeps same-email updates and isolated --account work working in both modes', () => {
    const sameEmail = CONNECTOR_PRESETS.find((p) => p.id === 'cli-linear-same-email')!;
    const isolated = CONNECTOR_PRESETS.find((p) => p.id === 'cli-ms365-isolated-work')!;

    for (const mode of ['upstream', 'patched'] as const) {
      const r1 = simulateAddConnector({ ...sameEmail.attempt, mode });
      expect(r1.ok).toBe(true);
      expect(r1.overwrittenConnector).toBeUndefined();

      const r2 = simulateAddConnector({ ...isolated.attempt, mode });
      expect(r2.ok).toBe(true);
      expect(r2.assignedName).toBe('ms365-work');
      expect(r2.sharedTokenCacheWith).toBeUndefined();
      expect(r2.after).toHaveLength(2);
    }
  });
});

describe('usagelog engine (#1843)', () => {
  it('achieves 100% exactness across EVERY byte offset 0..totalBytes on patched', () => {
    const { totalBytes } = serializeBatch(DEFAULT_USAGE_ROWS);
    expect(totalBytes).toBeGreaterThan(100);

    const patched = runByteOffsetSweep(DEFAULT_USAGE_ROWS, 'patched');
    expect(patched.totalOffsets).toBe(totalBytes + 1);
    expect(patched.exactOffsets).toBe(patched.totalOffsets);
    expect(patched.missingOffsets).toBe(0);
    expect(patched.duplicateOffsets).toBe(0);
    expect(patched.failedSampleOffsets).toEqual([]);

    const upstream = runByteOffsetSweep(DEFAULT_USAGE_ROWS, 'upstream');
    expect(upstream.missingOffsets).toBeGreaterThan(totalBytes - 5);
    expect(upstream.exactOffsets).toBeLessThan(5);

    const naive = runByteOffsetSweep(DEFAULT_USAGE_ROWS, 'naive-retry');
    expect(naive.missingOffsets).toBeGreaterThan(0);
    expect(naive.duplicateOffsets).toBeGreaterThan(0);
    expect(naive.exactOffsets).toBeLessThan(naive.totalOffsets);
  });

  it('handles exact pre-newline cuts via newline-guard and multi-byte UTF-8 payloads', () => {
    const { rowEnds } = serializeBatch(DEFAULT_USAGE_ROWS);
    const cutBeforeNl = simulateShortWriteCut(DEFAULT_USAGE_ROWS, rowEnds[0] - 1, 'patched');
    expect(cutBeforeNl.exact).toBe(true);
    expect(cutBeforeNl.readOutputs).toEqual([7, 11, 19]);
    expect(cutBeforeNl.segments.some((s) => s.kind === 'newline-guard')).toBe(true);
    expect(cutBeforeNl.segments.map((s) => s.text).join('')).toBe(cutBeforeNl.diskRaw);

    const utf8Batch: UsageBatchRow[] = [
      { id: 'mb-1', task: '🚀-東京-café', model: 'gpt-5-codex', input: 5, output: 3, day: '2025-04-10' },
      { id: 'mb-2', task: 'über-αβγ', model: 'gpt-5-codex', input: 8, output: 9, day: '2025-04-10' },
    ];
    const utf8Sweep = runByteOffsetSweep(utf8Batch, 'patched');
    expect(utf8Sweep.exactOffsets).toBe(utf8Sweep.totalOffsets);
    expect(utf8Sweep.missingOffsets).toBe(0);
    expect(utf8Sweep.duplicateOffsets).toBe(0);
  });
});

describe('sitefilter engine (#2715 residual)', () => {
  it('normalizes hosts and enforces PSL public/private suffix guards', () => {
    expect(bareHost('HTTPS://Alice.GitHub.IO:443/repo')).toBe('alice.github.io');
    expect(siteOfFilter('.github.io')).toBe('github.io');
    expect(normSite('.github.io')).toBeNull();
    expect(normSite('.vercel.app')).toBeNull();
    expect(normSite('.pages.dev')).toBeNull();
    expect(normSite('.co.uk')).toBeNull();
    expect(normSite('alice.github.io')).toBe('alice.github.io');
    expect(normSite('preview.myapp.vercel.app')).toBe('myapp.vercel.app');
    expect(normSite('a.b.example.co.uk')).toBe('example.co.uk');

    expect(blockedSite('accounts.google.co.uk')).not.toBeNull();
    expect(blockedSite('googleapis.com')).toBeNull();
    expect(blockedSite('stripe.com')).toBeNull();
  });

  it('excludes bare suffixes in patched sitesOf and siteloginsSiteOf while reproducing upstream leaks', () => {
    const upSites = sitesOf(SAMPLE_COOKIES, 'upstream');
    const paSites = sitesOf(SAMPLE_COOKIES, 'patched');

    expect(upSites.filter((e) => e.isPublicSuffix).map((e) => e.site).sort()).toEqual([
      'co.uk',
      'github.io',
      'googleapis.com',
      'pages.dev',
      'vercel.app',
    ]);
    expect(paSites.filter((e) => e.isPublicSuffix)).toEqual([]);
    expect(paSites.some((e) => e.site === 'alice.github.io')).toBe(true);
    expect(paSites.some((e) => e.site === 'my-app.europe-west1.run.app')).toBe(true);

    for (const suffix of ['github.io', 'vercel.app', 'pages.dev', 'co.uk', 'googleapis.com']) {
      expect(siteloginsSiteOf(suffix, 'upstream')).toBe(suffix);
      expect(siteloginsSiteOf(suffix, 'patched')).toBe('');
    }

    const audit = auditHosts(SAMPLE_HOSTS);
    expect(audit).toHaveLength(SAMPLE_HOSTS.length);
    expect(audit.filter((r) => r.risk === 'suffix-leak')).toHaveLength(5);
    expect(audit.find((r) => r.input === 'accounts.google.co.uk')?.risk).toBe('blocked');
    expect(audit.find((r) => r.input === 'googleapis.com')?.blockedReason).toBeNull();
    expect(audit.find((r) => r.input === 'stripe.com')?.risk).toBe('safe');
    expect(audit.find((r) => r.input === 'my-app.europe-west1.run.app')?.normSite).toBe(
      'my-app.europe-west1.run.app',
    );
  });
});

describe('lifecycle engine (web leaks)', () => {
  it('contains grounded live trace timestamps from 2026-12-21 localhost:5271 session', () => {
    expect(CAPTURED_LIVE_TRACE.length).toBeGreaterThanOrEqual(6);
    const serialized = JSON.stringify(CAPTURED_LIVE_TRACE);
    expect(serialized).toContain('18:24:18Z');
    expect(serialized).toContain('18:26:34Z');
    expect(serialized).toContain('18:31:24Z');
    expect(serialized).toContain('18:31:29Z');
    expect(serialized).toContain('18:31:34Z');
    expect(serialized).toContain('18:54:47Z');
  });

  it('simulates welcome-demo 4s leak and patched 0-retry behavior', () => {
    const up = simulateLifecycle('welcome-demo', 'upstream', 136);
    expect(up.totalRequests).toBe(35);
    expect(up.leakedRequests).toBe(35);

    const pa = simulateLifecycle('welcome-demo', 'patched', 136);
    expect(pa.totalRequests).toBe(0);
    expect(pa.leakedRequests).toBe(0);
  });

  it('simulates connectors-unmount 5s orphaned poll leak and patched cancellation', () => {
    const up = simulateLifecycle('connectors-unmount', 'upstream', 20, 4);
    expect(up.totalRequests).toBe(4);
    expect(up.leakedRequests).toBe(3);

    const pa = simulateLifecycle('connectors-unmount', 'patched', 20, 4);
    expect(pa.totalRequests).toBe(1);
    expect(pa.leakedRequests).toBe(0);
  });
});

describe('patches registry', () => {
  it('loads all 4 non-empty real unified diffs with accurate line counts', () => {
    expect(PATCH_RECORDS).toHaveLength(4);
    for (const rec of PATCH_RECORDS) {
      expect(rec.diff.length).toBeGreaterThan(200);
      expect(rec.diff).toContain('diff --git ');
      expect(rec.linesAdded).toBeGreaterThan(0);
      expect(rec.files.length).toBeGreaterThan(0);
      for (const f of rec.files) {
        expect(rec.diff).toContain(`a/${f}`);
      }
    }
  });
});

describe('60-case reliability eval suite', () => {
  it('returns total === 60, patchedPassed === 60, and regressionsFixed >= 35', () => {
    const summary = runEvalSuite();
    expect(summary.total).toBe(60);
    expect(summary.results).toHaveLength(60);
    expect(summary.patchedPassed).toBe(60);
    expect(summary.regressionsFixed).toBeGreaterThanOrEqual(35);
    expect(summary.upstreamPassed).toBe(summary.total - summary.regressionsFixed);

    const counts = { connectors: 0, usagelog: 0, sitefilter: 0, lifecycle: 0 };
    for (const r of summary.results) {
      counts[r.category] += 1;
      expect(r.patchedPass, `Case ${r.id} (${r.title}) failed on patched: ${r.patchedDetail}`).toBe(
        true,
      );
    }
    expect(counts).toEqual({
      connectors: 15,
      usagelog: 16,
      sitefilter: 15,
      lifecycle: 14,
    });
  });
});
