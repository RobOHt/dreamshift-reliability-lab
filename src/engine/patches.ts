import patch01 from '../../patches/01-connector-accounts-and-registry-keys.patch?raw';
import patch02 from '../../patches/02-usagelog-durable-write-sync.patch?raw';
import patch03 from '../../patches/03-sitefilter-public-suffix-guards.patch?raw';
import patch04 from '../../patches/04-web-polling-and-demo-browser-leaks.patch?raw';

export interface PatchRecord {
  id: string;
  filename: string;
  title: string;
  issueRef: string;
  files: string[];
  summary: string;
  testCommand: string;
  testResult: string;
  diff: string;
  linesAdded: number;
  linesRemoved: number;
}

function countDiffLines(diff: string): { linesAdded: number; linesRemoved: number } {
  let linesAdded = 0;
  let linesRemoved = 0;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('+') && !line.startsWith('+++')) {
      linesAdded += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      linesRemoved += 1;
    }
  }
  return { linesAdded, linesRemoved };
}

function makeRecord(
  meta: Omit<PatchRecord, 'linesAdded' | 'linesRemoved'>,
): PatchRecord {
  const { linesAdded, linesRemoved } = countDiffLines(meta.diff);
  return {
    ...meta,
    linesAdded,
    linesRemoved,
  };
}

export const PATCH_RECORDS: PatchRecord[] = [
  makeRecord({
    id: 'patch-01',
    filename: '01-connector-accounts-and-registry-keys.patch',
    title: 'Connector Multi-Account Email Guard & Colliding Registry Key Mapping',
    issueRef: '#6162 + #6164 residual',
    files: [
      'kit/lib/connectors.mjs',
      'kit/test/connector-accounts.test.mjs',
      'server/routes/connectorcatalog.ts',
      'server/connectorconnect.test.ts',
    ],
    summary:
      'Blocks silent overwrites and shared token-cache collisions when adding a distinct email without --account across CLI and pending Web Connect flows, and extends accountKey()/serviceKey() to map colliding numbered MCP Registry prefixes (e.g. weather-2 -> MCP_WEATHER_2_*).',
    testCommand: 'node --test kit/test/connector-accounts.test.mjs server/connectorconnect.test.ts',
    testResult:
      'dreamshift@66388f5 verified: 104/104 node --test pass, pnpm typecheck clean, pnpm build clean',
    diff: patch01,
  }),
  makeRecord({
    id: 'patch-02',
    filename: '02-usagelog-durable-write-sync.patch',
    title: 'Durable Usage Ledger Flush with Exact UTF-8 Byte-Offset & Torn-Line Isolation',
    issueRef: '#1843',
    files: ['server/usagelog.ts', 'server/usagelog.test.ts'],
    summary:
      'Retains unwritten rows in pending on ENOSPC/short writes, commits only rows whose full UTF-8 JSON span reached disk (jsonEnd <= written), and prepends a leading newline on retry when EOF is not 0x0a so torn lines never corrupt recovered rows.',
    testCommand: 'node --test server/usagelog.test.ts',
    testResult:
      'dreamshift@66388f5 verified: 104/104 node --test pass (exhaustive 0..N byte-offset sweep), pnpm typecheck clean, pnpm build clean',
    diff: patch02,
  }),
  makeRecord({
    id: 'patch-03',
    filename: '03-sitefilter-public-suffix-guards.patch',
    title: 'PSL Public & Private Suffix Guards in Cookie Handoff & Site Logins',
    issueRef: '#2715 residual',
    files: [
      'server/sitefilter.ts',
      'server/sitefilter.test.ts',
      'server/sitelogins.ts',
      'server/sitelogins.test.ts',
    ],
    summary:
      'Excludes bare public and private suffixes (.github.io, .vercel.app, .pages.dev, .co.uk) from sitesOf() handoff candidates and prevents sitelogins.siteOf() from falling back to the last 2 labels when registrable() returns null.',
    testCommand: 'node --test server/sitefilter.test.ts server/sitelogins.test.ts',
    testResult:
      'dreamshift@66388f5 verified: 104/104 node --test pass, pnpm typecheck clean, pnpm build clean',
    diff: patch03,
  }),
  makeRecord({
    id: 'patch-04',
    filename: '04-web-polling-and-demo-browser-leaks.patch',
    title: 'Demo Mode ServerBrowser Guard & ConnectorCatalog Unmount Polling Cancellation',
    issueRef: 'Live web lifecycle leaks',
    files: ['web/Browser.tsx', 'web/ConnectorCatalog.tsx'],
    summary:
      'Short-circuits ServerBrowser ticket polling via inDemo() on #/welcome and increments seq.current++ inside useCatalogList cleanup so in-flight GET /api/connectors/catalog responses cannot re-arm orphaned 5s poll timers after Settings unmounts.',
    testCommand: 'pnpm typecheck && pnpm build (plus live http://localhost:5271 verification)',
    testResult:
      'dreamshift@66388f5 verified: 104/104 node --test pass, pnpm typecheck clean, pnpm build clean, 0 demo browser/ticket retries live',
    diff: patch04,
  }),
];
