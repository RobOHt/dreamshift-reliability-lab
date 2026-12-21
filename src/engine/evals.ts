import {
  accountKey,
  serviceKey,
  simulateAddConnector,
  type AddAttempt,
  type Mode,
  type StoredConnector,
} from './connectors';
import {
  DEFAULT_USAGE_ROWS,
  runByteOffsetSweep,
  serializeBatch,
  simulateShortWriteCut,
  type UsageBatchRow,
} from './usagelog';
import {
  blockedSite,
  normSite,
  SAMPLE_COOKIES,
  siteloginsSiteOf,
  sitesOf,
} from './sitefilter';
import { simulateLifecycle } from './lifecycle';

export type EvalCategory = 'connectors' | 'usagelog' | 'sitefilter' | 'lifecycle';

export interface EvalCaseResult {
  id: string;
  category: EvalCategory;
  title: string;
  bugRef: string;
  upstreamPass: boolean;
  patchedPass: boolean;
  upstreamDetail: string;
  patchedDetail: string;
}

export interface EvalSuiteSummary {
  total: number;
  upstreamPassed: number;
  patchedPassed: number;
  regressionsFixed: number;
  results: EvalCaseResult[];
}

interface ModeEval {
  pass: boolean;
  detail: string;
}

function makeCase(
  id: string,
  category: EvalCategory,
  title: string,
  bugRef: string,
  fn: (mode: Mode) => ModeEval,
): EvalCaseResult {
  const up = fn('upstream');
  const pa = fn('patched');
  return {
    id,
    category,
    title,
    bugRef,
    upstreamPass: up.pass,
    patchedPass: pa.pass,
    upstreamDetail: up.detail,
    patchedDetail: pa.detail,
  };
}

const MS365_ALICE: StoredConnector = {
  name: 'ms365',
  service: 'ms365',
  source: 'recipe',
  email: 'alice@example.com',
  keys: [],
  tokenCachePath: '~/.dreamshift/connectors/ms365/token-cache.json',
};

const MS365_ALICE_PENDING: StoredConnector = {
  ...MS365_ALICE,
  pendingSignin: true,
};

const LINEAR_ALICE: StoredConnector = {
  name: 'linear',
  service: 'linear',
  source: 'recipe',
  email: 'alice@example.com',
  keys: ['LINEAR_API_KEY'],
};

const WEATHER_LEGACY: StoredConnector = {
  name: 'weather',
  service: 'weather-legacy',
  source: 'registry',
  keys: ['MCP_WEATHER_TOKEN'],
};

function runConnectorEvals(): EvalCaseResult[] {
  const add = (mode: Mode, attempt: Omit<AddAttempt, 'mode'>) =>
    simulateAddConnector({ ...attempt, mode });

  return [
    makeCase(
      'conn-01',
      'connectors',
      'CLI ms365 refuses distinct email overwrite without --account',
      '#6162',
      (mode) => {
        const res = add(mode, {
          channel: 'cli',
          service: 'ms365',
          source: 'recipe',
          email: 'bob@example.com',
          existing: [MS365_ALICE],
        });
        const aliceIntact = res.after.find((c) => c.name === 'ms365')?.email === 'alice@example.com';
        return {
          pass: !res.ok && aliceIntact,
          detail: `ok=${res.ok}, status=${res.status}, ms365.email=${res.after.find((c) => c.name === 'ms365')?.email}`,
        };
      },
    ),
    makeCase(
      'conn-02',
      'connectors',
      'CLI ms365 prevents Bob from reusing Alice token cache path',
      '#6162',
      (mode) => {
        const res = add(mode, {
          channel: 'cli',
          service: 'ms365',
          source: 'recipe',
          email: 'bob@example.com',
          existing: [MS365_ALICE],
        });
        return {
          pass: !res.sharedTokenCacheWith && !res.overwrittenConnector,
          detail: `sharedTokenCacheWith=${res.sharedTokenCacheWith ?? 'none'}, overwritten=${res.overwrittenConnector ?? 'none'}`,
        };
      },
    ),
    makeCase(
      'conn-03',
      'connectors',
      'CLI linear refuses distinct email overwrite without --account',
      '#6162',
      (mode) => {
        const res = add(mode, {
          channel: 'cli',
          service: 'linear',
          source: 'recipe',
          email: 'bob@example.com',
          suppliedKeys: { LINEAR_API_KEY: 'lin_bob' },
          existing: [LINEAR_ALICE],
        });
        return {
          pass: !res.ok && res.after[0]?.email === 'alice@example.com',
          detail: `ok=${res.ok}, after[0].email=${res.after[0]?.email}`,
        };
      },
    ),
    makeCase(
      'conn-04',
      'connectors',
      'CLI distinct email check trims whitespace and ignores case',
      '#6162',
      (mode) => {
        const res = add(mode, {
          channel: 'cli',
          service: 'linear',
          source: 'recipe',
          email: '  BOB@Example.COM  ',
          suppliedKeys: { LINEAR_API_KEY: 'lin_bob' },
          existing: [LINEAR_ALICE],
        });
        return {
          pass: !res.ok && Boolean(res.missingAccount?.includes('linear')),
          detail: `ok=${res.ok}, missingAccount=${JSON.stringify(res.missingAccount ?? [])}`,
        };
      },
    ),
    makeCase(
      'conn-05',
      'connectors',
      'Web Connect blocks distinct email overwrite on pending ms365',
      '#6162',
      (mode) => {
        const res = add(mode, {
          channel: 'web',
          service: 'ms365',
          source: 'recipe',
          email: 'bob@example.com',
          existing: [MS365_ALICE_PENDING],
        });
        return {
          pass: !res.ok && res.status === 400 && Boolean(res.missingAccount?.includes('ms365')),
          detail: `ok=${res.ok}, status=${res.status}, missingAccount=${JSON.stringify(res.missingAccount ?? [])}`,
        };
      },
    ),
    makeCase(
      'conn-06',
      'connectors',
      'Web Connect blocks distinct email takeover on pending linear',
      '#6162',
      (mode) => {
        const res = add(mode, {
          channel: 'web',
          service: 'linear',
          source: 'recipe',
          email: 'carol@example.com',
          suppliedKeys: { LINEAR_API_KEY: 'lin_carol' },
          existing: [{ ...LINEAR_ALICE, pendingSignin: true }],
        });
        return {
          pass: !res.ok && res.after[0]?.email === 'alice@example.com',
          detail: `ok=${res.ok}, status=${res.status}, email=${res.after[0]?.email}`,
        };
      },
    ),
    makeCase(
      'conn-07',
      'connectors',
      'accountKey maps colliding registry MCP_WEATHER_TOKEN -> MCP_WEATHER_2_TOKEN',
      '#6164',
      (mode) => {
        const got = accountKey(
          'MCP_WEATHER_TOKEN',
          ['MCP_WEATHER_2_TOKEN'],
          undefined,
          'weather-2',
          mode,
        );
        return {
          pass: got === 'MCP_WEATHER_2_TOKEN',
          detail: `mapped=${got}`,
        };
      },
    ),
    makeCase(
      'conn-08',
      'connectors',
      'serviceKey reverse-maps MCP_WEATHER_2_TOKEN -> MCP_WEATHER_TOKEN',
      '#6164',
      (mode) => {
        const got = serviceKey('MCP_WEATHER_2_TOKEN', undefined, 'weather-2', mode);
        return {
          pass: got === 'MCP_WEATHER_TOKEN',
          detail: `serviceKey=${got}`,
        };
      },
    ),
    makeCase(
      'conn-09',
      'connectors',
      'Web Connect colliding registry weather-2 succeeds with renamed key',
      '#6164',
      (mode) => {
        const res = add(mode, {
          channel: 'web',
          service: 'weather',
          source: 'registry',
          collidingIndex: 2,
          suppliedKeys: { MCP_WEATHER_TOKEN: 'sk-weather-2' },
          existing: [WEATHER_LEGACY],
        });
        return {
          pass: res.ok && res.status === 200 && res.storedKeys.includes('MCP_WEATHER_2_TOKEN'),
          detail: `ok=${res.ok}, status=${res.status}, storedKeys=${JSON.stringify(res.storedKeys)}`,
        };
      },
    ),
    makeCase(
      'conn-10',
      'connectors',
      'Multi-word colliding registry my-docs-3 maps MCP_MY_DOCS_API_KEY both ways',
      '#6164',
      (mode) => {
        const fwd = accountKey(
          'MCP_MY_DOCS_API_KEY',
          ['MCP_MY_DOCS_3_API_KEY'],
          undefined,
          'my-docs-3',
          mode,
        );
        const rev = serviceKey('MCP_MY_DOCS_3_API_KEY', undefined, 'my-docs-3', mode);
        return {
          pass: fwd === 'MCP_MY_DOCS_3_API_KEY' && rev === 'MCP_MY_DOCS_API_KEY',
          detail: `fwd=${fwd}, rev=${rev}`,
        };
      },
    ),
    makeCase(
      'conn-11',
      'connectors',
      'Invariant: CLI same-email re-add (case-insensitive) remains allowed',
      '#6162',
      (mode) => {
        const res = add(mode, {
          channel: 'cli',
          service: 'linear',
          source: 'recipe',
          email: 'ALICE@example.com',
          suppliedKeys: { LINEAR_API_KEY: 'lin_rotated' },
          existing: [LINEAR_ALICE],
        });
        return {
          pass: res.ok && !res.overwrittenConnector && res.after[0]?.email === 'ALICE@example.com',
          detail: `ok=${res.ok}, email=${res.after[0]?.email}`,
        };
      },
    ),
    makeCase(
      'conn-12',
      'connectors',
      'Invariant: Web Connect same-email completion of pending ms365 stays allowed',
      '#6162',
      (mode) => {
        const res = add(mode, {
          channel: 'web',
          service: 'ms365',
          source: 'recipe',
          email: 'ALICE@example.com',
          existing: [MS365_ALICE_PENDING],
        });
        return {
          pass: res.ok && !res.overwrittenConnector && res.after[0]?.pendingSignin === false,
          detail: `ok=${res.ok}, pendingSignin=${String(res.after[0]?.pendingSignin)}`,
        };
      },
    ),
    makeCase(
      'conn-13',
      'connectors',
      'Invariant: CLI ms365 --account work isolates token cache and keeps Alice',
      '#6162',
      (mode) => {
        const res = add(mode, {
          channel: 'cli',
          service: 'ms365',
          source: 'recipe',
          email: 'bob@example.com',
          account: 'work',
          existing: [MS365_ALICE],
        });
        const work = res.after.find((c) => c.name === 'ms365-work');
        const alice = res.after.find((c) => c.name === 'ms365');
        return {
          pass:
            res.ok &&
            Boolean(work) &&
            Boolean(alice) &&
            work?.tokenCachePath !== alice?.tokenCachePath &&
            !res.sharedTokenCacheWith,
          detail: `assigned=${res.assignedName}, count=${res.after.length}, cache=${work?.tokenCachePath}`,
        };
      },
    ),
    makeCase(
      'conn-14',
      'connectors',
      'Invariant: account-suffixed accountKey/serviceKey round-trips LINEAR_API_KEY_WORK',
      '#6164',
      (mode) => {
        const fwd = accountKey(
          'LINEAR_API_KEY',
          ['LINEAR_API_KEY_WORK'],
          'work',
          'linear-work',
          mode,
        );
        const rev = serviceKey('LINEAR_API_KEY_WORK', 'work', 'linear-work', mode);
        return {
          pass: fwd === 'LINEAR_API_KEY_WORK' && rev === 'LINEAR_API_KEY',
          detail: `fwd=${fwd}, rev=${rev}`,
        };
      },
    ),
    makeCase(
      'conn-15',
      'connectors',
      'Invariant: serviceKey preserves SHARED and exact-suffix _ACME keys untouched',
      '#6164',
      (mode) => {
        const a = serviceKey('SHARED', 'acme', undefined, mode);
        const b = serviceKey('_ACME', 'acme', undefined, mode);
        return {
          pass: a === 'SHARED' && b === '_ACME',
          detail: `SHARED->${a}, _ACME->${b}`,
        };
      },
    ),
  ];
}

function runUsageLogEvals(): EvalCaseResult[] {
  const { totalBytes, rowEnds } = serializeBatch(DEFAULT_USAGE_ROWS);

  const utf8Rows: UsageBatchRow[] = [
    { id: 'u0', task: '日本語-café-🚀', model: 'gpt-5-codex', input: 12, output: 5, day: '2025-04-10' },
    { id: 'u1', task: 'résumé-αβγ', model: 'gpt-5-codex', input: 15, output: 13, day: '2025-04-10' },
  ];

  const singleRow: UsageBatchRow[] = [
    { id: 'enospc-1', task: 'enospc-t', model: 'claude-sonnet-4-6', input: 100, output: 42, day: '2025-04-10' },
  ];

  const cutCase = (
    id: string,
    title: string,
    cutByte: number,
    rows: UsageBatchRow[] = DEFAULT_USAGE_ROWS,
  ): EvalCaseResult =>
    makeCase(id, 'usagelog', title, '#1843', (mode) => {
      const res = simulateShortWriteCut(rows, cutByte, mode);
      return {
        pass: res.exact,
        detail: `read=${JSON.stringify(res.readOutputs)}, missing=${res.missingCount}, dup=${res.duplicateCount}`,
      };
    });

  return [
    cutCase('usage-01', 'Total ENOSPC (cutByte=0) recovers exact [7, 11, 19]', 0),
    cutCase('usage-02', 'Cut at byte 1 (after opening brace) isolates torn prefix', 1),
    cutCase('usage-03', 'Cut mid-row-0 JSON (byte 25) recovers exact [7, 11, 19]', 25),
    cutCase(
      'usage-04',
      'Cut right before row-0 newline isolates row 0 via leading-newline guard',
      rowEnds[0] - 1,
    ),
    cutCase(
      'usage-05',
      'Cut right after row-0 newline writes rows 1 & 2 with 0 duplicates',
      rowEnds[0],
    ),
    cutCase(
      'usage-06',
      'Cut mid-row-1 JSON isolates torn line and recovers exact [7, 11, 19]',
      rowEnds[0] + 18,
    ),
    cutCase(
      'usage-07',
      'Cut right before row-1 newline isolates row 1 and recovers row 2',
      rowEnds[1] - 1,
    ),
    cutCase(
      'usage-08',
      'Cut right after row-1 newline writes row 2 only with 0 duplicates',
      rowEnds[1],
    ),
    cutCase(
      'usage-09',
      'Cut mid-row-2 JSON isolates torn suffix and recovers exact [7, 11, 19]',
      rowEnds[1] + 20,
    ),
    makeCase(
      'usage-10',
      'usagelog',
      'Exhaustive byte sweep 0..totalBytes on [7, 11, 19] has 0 drops & 0 duplicates',
      '#1843',
      (mode) => {
        const s = runByteOffsetSweep(DEFAULT_USAGE_ROWS, mode);
        return {
          pass: s.exactOffsets === s.totalOffsets && s.missingOffsets === 0 && s.duplicateOffsets === 0,
          detail: `exact=${s.exactOffsets}/${s.totalOffsets}, missing=${s.missingOffsets}, dup=${s.duplicateOffsets}`,
        };
      },
    ),
    makeCase(
      'usage-11',
      'usagelog',
      'Exhaustive byte sweep on multi-byte UTF-8 batch achieves 100% exactness',
      '#1843',
      (mode) => {
        const s = runByteOffsetSweep(utf8Rows, mode);
        return {
          pass: s.exactOffsets === s.totalOffsets && s.missingOffsets === 0 && s.duplicateOffsets === 0,
          detail: `exact=${s.exactOffsets}/${s.totalOffsets}, missing=${s.missingOffsets}, dup=${s.duplicateOffsets}`,
        };
      },
    ),
    cutCase('usage-12', 'Single-row transient ENOSPC (cutByte=0) recovers exact [42]', 0, singleRow),
    makeCase(
      'usage-13',
      'usagelog',
      'Short write at row-0 boundary retains exactly 2 rows in pending after failure',
      '#1843',
      (mode) => {
        const res = simulateShortWriteCut(DEFAULT_USAGE_ROWS, rowEnds[0], mode);
        return {
          pass: res.pendingAfterFail === 2 && res.exact,
          detail: `pendingAfterFail=${res.pendingAfterFail}, exact=${res.exact}`,
        };
      },
    ),
    makeCase(
      'usage-14',
      'usagelog',
      'Invariant: unobstructed full write (cutByte=totalBytes) succeeds with 0 pending',
      '#1843',
      (mode) => {
        const res = simulateShortWriteCut(DEFAULT_USAGE_ROWS, totalBytes, mode);
        return {
          pass: res.exact && res.pendingAfterFail === 0,
          detail: `read=${JSON.stringify(res.readOutputs)}, pendingAfterFail=${res.pendingAfterFail}`,
        };
      },
    ),
    makeCase(
      'usage-15',
      'usagelog',
      'Invariant: cut after final closing brace leaves all 3 JSON rows readable',
      '#1843',
      (mode) => {
        const res = simulateShortWriteCut(DEFAULT_USAGE_ROWS, totalBytes - 1, mode);
        return {
          pass: res.exact && res.pendingAfterFail === 0,
          detail: `read=${JSON.stringify(res.readOutputs)}, pendingAfterFail=${res.pendingAfterFail}`,
        };
      },
    ),
    makeCase(
      'usage-16',
      'usagelog',
      'Invariant: empty usage batch produces 0 bytes and exact []',
      '#1843',
      (mode) => {
        const res = simulateShortWriteCut([], 0, mode);
        return {
          pass: res.exact && res.totalBytes === 0 && res.readOutputs.length === 0,
          detail: `totalBytes=${res.totalBytes}, exact=${res.exact}`,
        };
      },
    ),
  ];
}

function runSiteFilterEvals(): EvalCaseResult[] {
  return [
    makeCase(
      'site-01',
      'sitefilter',
      'sitesOf excludes bare private suffix .github.io',
      '#2715',
      (mode) => {
        const list = sitesOf([{ name: 's', value: '1', domain: '.github.io' }], mode);
        return {
          pass: list.length === 0,
          detail: `sites=${JSON.stringify(list.map((e) => e.site))}`,
        };
      },
    ),
    makeCase(
      'site-02',
      'sitefilter',
      'sitesOf excludes bare private suffix .vercel.app',
      '#2715',
      (mode) => {
        const list = sitesOf([{ name: 's', value: '1', domain: '.vercel.app' }], mode);
        return {
          pass: list.length === 0,
          detail: `sites=${JSON.stringify(list.map((e) => e.site))}`,
        };
      },
    ),
    makeCase(
      'site-03',
      'sitefilter',
      'sitesOf excludes bare private suffix .pages.dev',
      '#2715',
      (mode) => {
        const list = sitesOf([{ name: 's', value: '1', domain: '.pages.dev' }], mode);
        return {
          pass: list.length === 0,
          detail: `sites=${JSON.stringify(list.map((e) => e.site))}`,
        };
      },
    ),
    makeCase(
      'site-04',
      'sitefilter',
      'sitesOf excludes bare public suffix .co.uk',
      '#2715',
      (mode) => {
        const list = sitesOf([{ name: 's', value: '1', domain: '.co.uk' }], mode);
        return {
          pass: list.length === 0,
          detail: `sites=${JSON.stringify(list.map((e) => e.site))}`,
        };
      },
    ),
    makeCase(
      'site-05',
      'sitefilter',
      'sitesOf on mixed SAMPLE_COOKIES emits 0 bare public-suffix candidates',
      '#2715',
      (mode) => {
        const list = sitesOf(SAMPLE_COOKIES, mode);
        const leaked = list.filter((e) => e.isPublicSuffix);
        return {
          pass: leaked.length === 0 && list.some((e) => e.site === 'alice.github.io'),
          detail: `leaked=${JSON.stringify(leaked.map((e) => e.site))}, total=${list.length}`,
        };
      },
    ),
    makeCase(
      'site-06',
      'sitefilter',
      'siteloginsSiteOf rejects bare github.io instead of falling back',
      '#2715',
      (mode) => {
        const got = siteloginsSiteOf('github.io', mode);
        return { pass: got === '', detail: `siteOf('github.io')='${got}'` };
      },
    ),
    makeCase(
      'site-07',
      'sitefilter',
      'siteloginsSiteOf rejects bare vercel.app instead of falling back',
      '#2715',
      (mode) => {
        const got = siteloginsSiteOf('vercel.app', mode);
        return { pass: got === '', detail: `siteOf('vercel.app')='${got}'` };
      },
    ),
    makeCase(
      'site-08',
      'sitefilter',
      'siteloginsSiteOf rejects bare pages.dev instead of falling back',
      '#2715',
      (mode) => {
        const got = siteloginsSiteOf('pages.dev', mode);
        return { pass: got === '', detail: `siteOf('pages.dev')='${got}'` };
      },
    ),
    makeCase(
      'site-09',
      'sitefilter',
      'siteloginsSiteOf rejects bare co.uk instead of falling back',
      '#2715',
      (mode) => {
        const got = siteloginsSiteOf('co.uk', mode);
        return { pass: got === '', detail: `siteOf('co.uk')='${got}'` };
      },
    ),
    makeCase(
      'site-10',
      'sitefilter',
      'Invariant: alice.github.io remains valid across sitesOf, normSite, and sitelogins',
      '#2715',
      (mode) => {
        const listed = sitesOf([{ name: 'ok', value: '1', domain: 'alice.github.io' }], mode);
        const sl = siteloginsSiteOf('alice.github.io', mode);
        const ns = normSite('alice.github.io');
        return {
          pass:
            listed.length === 1 &&
            listed[0].site === 'alice.github.io' &&
            listed[0].blocked === null &&
            sl === 'alice.github.io' &&
            ns === 'alice.github.io',
          detail: `sitesOf=${listed[0]?.site}, sl=${sl}, norm=${ns}`,
        };
      },
    ),
    makeCase(
      'site-11',
      'sitefilter',
      'Invariant: preview.myapp.vercel.app resolves to myapp.vercel.app and stays allowed',
      '#2715',
      (mode) => {
        const sl = siteloginsSiteOf('preview.myapp.vercel.app', mode);
        const ns = normSite('preview.myapp.vercel.app');
        const bl = blockedSite('preview.myapp.vercel.app');
        return {
          pass: sl === 'myapp.vercel.app' && ns === 'myapp.vercel.app' && bl === null,
          detail: `sl=${sl}, norm=${ns}, blocked=${bl}`,
        };
      },
    ),
    makeCase(
      'site-12',
      'sitefilter',
      'Invariant: a.b.example.co.uk resolves to example.co.uk cleanly',
      '#2715',
      (mode) => {
        const sl = siteloginsSiteOf('a.b.example.co.uk', mode);
        const ns = normSite('a.b.example.co.uk');
        return {
          pass: sl === 'example.co.uk' && ns === 'example.co.uk',
          detail: `sl=${sl}, norm=${ns}`,
        };
      },
    ),
    makeCase(
      'site-13',
      'sitefilter',
      'Invariant: accounts.google.co.uk is recognized as google.co.uk and blocked',
      '#2715',
      (mode) => {
        const sl = siteloginsSiteOf('accounts.google.co.uk', mode);
        const bl = blockedSite('accounts.google.co.uk');
        return {
          pass: sl === 'google.co.uk' && bl !== null,
          detail: `sl=${sl}, blocked=${bl}`,
        };
      },
    ),
    makeCase(
      'site-14',
      'sitefilter',
      'Invariant: googleapis.com and maps.googleapis.com stay allowed by blockedSite',
      '#2715',
      (mode) => {
        const blRoot = blockedSite('googleapis.com');
        const blSub = blockedSite('maps.googleapis.com');
        const subSite = siteloginsSiteOf('maps.googleapis.com', mode);
        return {
          pass: blRoot === null && blSub === null && subSite === 'maps.googleapis.com',
          detail: `blocked(googleapis.com)=${blRoot}, blocked(maps.googleapis.com)=${blSub}, sub=${subSite}`,
        };
      },
    ),
    makeCase(
      'site-15',
      'sitefilter',
      'Invariant: stripe.com, my-app.europe-west1.run.app, and IPv4 hosts stay valid',
      '#2715',
      (mode) => {
        const stripe = siteloginsSiteOf('stripe.com', mode);
        const runHost = siteloginsSiteOf('my-app.europe-west1.run.app', mode);
        const ip = siteloginsSiteOf('192.168.1.10', mode);
        return {
          pass:
            stripe === 'stripe.com' &&
            blockedSite('stripe.com') === null &&
            runHost === 'my-app.europe-west1.run.app' &&
            blockedSite('my-app.europe-west1.run.app') === null &&
            ip === '192.168.1.10',
          detail: `stripe=${stripe}, run=${runHost}, ip=${ip}`,
        };
      },
    ),
  ];
}

function runLifecycleEvals(): EvalCaseResult[] {
  return [
    makeCase(
      'life-01',
      'lifecycle',
      'Welcome demo at mount (0s) fires 0 POST /api/browser/ticket requests',
      'Browser.tsx',
      (mode) => {
        const res = simulateLifecycle('welcome-demo', mode, 0);
        return {
          pass: res.totalRequests === 0 && res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-02',
      'lifecycle',
      'Welcome demo over 12s fires 0 leaked browser ticket retries',
      'Browser.tsx',
      (mode) => {
        const res = simulateLifecycle('welcome-demo', mode, 12);
        return {
          pass: res.totalRequests === 0 && res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-03',
      'lifecycle',
      'Welcome demo over 60s fires 0 leaked browser ticket retries',
      'Browser.tsx',
      (mode) => {
        const res = simulateLifecycle('welcome-demo', mode, 60);
        return {
          pass: res.totalRequests === 0 && res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-04',
      'lifecycle',
      'Welcome demo over 136s (18:24:18Z–18:26:34Z trace window) fires 0 retries',
      'Browser.tsx',
      (mode) => {
        const res = simulateLifecycle('welcome-demo', mode, 136);
        return {
          pass: res.totalRequests === 0 && res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-05',
      'lifecycle',
      'Welcome demo closed early at 8s still emits 0 browser ticket requests',
      'Browser.tsx',
      (mode) => {
        const res = simulateLifecycle('welcome-demo', mode, 30, 8);
        return {
          pass: res.totalRequests === 0 && res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-06',
      'lifecycle',
      'ConnectorCatalog unmounted immediately (t=0s) leaks 0 polls over 15s',
      'ConnectorCatalog.tsx',
      (mode) => {
        const res = simulateLifecycle('connectors-unmount', mode, 15, 0);
        return {
          pass: res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-07',
      'lifecycle',
      'Settings closed at t=4s (18:31:24Z trace) leaks 0 polls over 15s',
      'ConnectorCatalog.tsx',
      (mode) => {
        const res = simulateLifecycle('connectors-unmount', mode, 15, 4);
        return {
          pass: res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-08',
      'lifecycle',
      'Settings closed at t=4s leaks 0 orphaned catalog polls over 60s',
      'ConnectorCatalog.tsx',
      (mode) => {
        const res = simulateLifecycle('connectors-unmount', mode, 60, 4);
        return {
          pass: res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-09',
      'lifecycle',
      'Settings closed at t=10s after 2 legitimate polls stops cleanly over 30s',
      'ConnectorCatalog.tsx',
      (mode) => {
        const res = simulateLifecycle('connectors-unmount', mode, 30, 10);
        return {
          pass: res.leakedRequests === 0 && res.totalRequests === 2,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-10',
      'lifecycle',
      'Settings closed mid-interval (t=2.5s) leaks 0 polls over 20s',
      'ConnectorCatalog.tsx',
      (mode) => {
        const res = simulateLifecycle('connectors-unmount', mode, 20, 2.5);
        return {
          pass: res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-11',
      'lifecycle',
      'Invariant: Settings open for entire 20s performs 5 legitimate polls with 0 leaks',
      'ConnectorCatalog.tsx',
      (mode) => {
        const res = simulateLifecycle('connectors-unmount', mode, 20, 25);
        return {
          pass: res.totalRequests === 5 && res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-12',
      'lifecycle',
      'Invariant: ConnectorCatalog still performs its initial t=0 fetch on mount',
      'ConnectorCatalog.tsx',
      (mode) => {
        const res = simulateLifecycle('connectors-unmount', mode, 15, 4);
        const initial = res.events.find((e) => e.tSec === 0 && !e.leaked);
        return {
          pass: Boolean(initial),
          detail: `initialEvent=${initial ? `${initial.method} ${initial.path}` : 'missing'}`,
        };
      },
    ),
    makeCase(
      'life-13',
      'lifecycle',
      'Invariant: Unmounting at end of window (t=10s of 10s) emits 0 post-unmount leaks',
      'ConnectorCatalog.tsx',
      (mode) => {
        const res = simulateLifecycle('connectors-unmount', mode, 10, 10);
        return {
          pass: res.leakedRequests === 0,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
    makeCase(
      'life-14',
      'lifecycle',
      'Invariant: Window shorter than 5s after unmount emits 0 leaked events',
      'ConnectorCatalog.tsx',
      (mode) => {
        const res = simulateLifecycle('connectors-unmount', mode, 7, 4);
        return {
          pass: res.leakedRequests === 0 && res.totalRequests === 1,
          detail: `total=${res.totalRequests}, leaked=${res.leakedRequests}`,
        };
      },
    ),
  ];
}

/**
 * Executes the 60-case deterministic reliability evaluation suite
 * (15 connectors, 16 usagelog, 15 sitefilter, 14 lifecycle) across upstream vs patched.
 */
export function runEvalSuite(): EvalSuiteSummary {
  const results: EvalCaseResult[] = [
    ...runConnectorEvals(),
    ...runUsageLogEvals(),
    ...runSiteFilterEvals(),
    ...runLifecycleEvals(),
  ];

  let upstreamPassed = 0;
  let patchedPassed = 0;
  let regressionsFixed = 0;

  for (const r of results) {
    if (r.upstreamPass) upstreamPassed += 1;
    if (r.patchedPass) patchedPassed += 1;
    if (!r.upstreamPass && r.patchedPass) regressionsFixed += 1;
  }

  return {
    total: results.length,
    upstreamPassed,
    patchedPassed,
    regressionsFixed,
    results,
  };
}
