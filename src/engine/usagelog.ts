export type LedgerStrategy = 'upstream' | 'naive-retry' | 'patched';

export interface UsageBatchRow {
  id: string;
  task: string;
  model: string;
  input: number;
  output: number;
  day: string;
}

export interface DiskSegment {
  text: string;
  kind: 'committed' | 'torn' | 'newline-guard' | 'recovered';
}

export interface SingleCutResult {
  cutByte: number;
  totalBytes: number;
  strategy: LedgerStrategy;
  expectedOutputs: number[];
  readOutputs: number[];
  exact: boolean;
  missingCount: number;
  duplicateCount: number;
  diskRaw: string;
  segments: DiskSegment[];
  pendingAfterFail: number;
  notes: string;
}

export interface ByteSweepSummary {
  strategy: LedgerStrategy;
  totalOffsets: number;
  exactOffsets: number;
  missingOffsets: number;
  duplicateOffsets: number;
  failedSampleOffsets: number[];
}

export const DEFAULT_USAGE_ROWS: UsageBatchRow[] = [
  {
    id: 'codex:th0:turn0:r0',
    task: 'sweep-t',
    model: 'gpt-5-codex',
    input: 10,
    output: 7,
    day: '2025-04-10',
  },
  {
    id: 'codex:th0:turn0:r1',
    task: 'sweep-t',
    model: 'gpt-5-codex',
    input: 10,
    output: 11,
    day: '2025-04-10',
  },
  {
    id: 'codex:th0:turn0:r2',
    task: 'sweep-t',
    model: 'gpt-5-codex',
    input: 10,
    output: 19,
    day: '2025-04-10',
  },
];

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: false });

interface EncodedSpan {
  row: UsageBatchRow;
  lineStart: number;
  jsonEnd: number;
  lineEnd: number;
  lineBytes: Uint8Array;
}

function encodeRowJson(row: UsageBatchRow): string {
  return JSON.stringify({
    id: row.id,
    task: row.task,
    model: row.model,
    i: row.input,
    o: row.output,
    day: row.day,
  });
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function buildSpans(rows: UsageBatchRow[]): {
  bytes: Uint8Array;
  raw: string;
  spans: EncodedSpan[];
} {
  const chunks: Uint8Array[] = [];
  const spans: EncodedSpan[] = [];
  let offset = 0;

  for (const row of rows) {
    const jsonBytes = encoder.encode(encodeRowJson(row));
    const lineBytes = new Uint8Array(jsonBytes.length + 1);
    lineBytes.set(jsonBytes, 0);
    lineBytes[jsonBytes.length] = 0x0a; // '\n'

    const lineStart = offset;
    const jsonEnd = offset + jsonBytes.length;
    const lineEnd = jsonEnd + 1;
    spans.push({ row, lineStart, jsonEnd, lineEnd, lineBytes });
    chunks.push(lineBytes);
    offset = lineEnd;
  }

  const bytes = concatBytes(chunks);
  const raw = decoder.decode(bytes);
  return { bytes, raw, spans };
}

export function serializeBatch(rows: UsageBatchRow[]): {
  raw: string;
  totalBytes: number;
  rowEnds: number[];
} {
  const { bytes, raw, spans } = buildSpans(rows);
  return {
    raw,
    totalBytes: bytes.length,
    rowEnds: spans.map((s) => s.lineEnd),
  };
}

interface ParsedLedgerRow {
  id: string;
  o: number;
}

function parseLedger(diskBytes: Uint8Array): ParsedLedgerRow[] {
  if (diskBytes.length === 0) return [];
  const text = decoder.decode(diskBytes);
  const parsed: ParsedLedgerRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line) as Partial<ParsedLedgerRow>;
      if (typeof obj.id === 'string' && typeof obj.o === 'number') {
        parsed.push({ id: obj.id, o: obj.o });
      }
    } catch {
      // Torn or merged JSONL lines are skipped by Dreamshift's ledger reader.
    }
  }
  return parsed;
}

function evaluateReadout(
  rows: UsageBatchRow[],
  parsed: ParsedLedgerRow[],
): {
  expectedOutputs: number[];
  readOutputs: number[];
  missingCount: number;
  duplicateCount: number;
  exact: boolean;
} {
  const expectedOutputs = rows.map((r) => r.output);
  const readOutputs = parsed.map((p) => p.o);

  const counts = new Map<string, number>();
  for (const p of parsed) {
    counts.set(p.id, (counts.get(p.id) ?? 0) + 1);
  }

  let missingCount = 0;
  let duplicateCount = 0;
  for (const r of rows) {
    const c = counts.get(r.id) ?? 0;
    if (c === 0) missingCount += 1;
    else if (c > 1) duplicateCount += c - 1;
  }

  const exact =
    missingCount === 0 &&
    duplicateCount === 0 &&
    readOutputs.length === expectedOutputs.length &&
    readOutputs.every((val, i) => val === expectedOutputs[i]);

  return { expectedOutputs, readOutputs, missingCount, duplicateCount, exact };
}

/**
 * Simulates a short write / ENOSPC interrupting `flushUsage()` at exact UTF-8 byte offset `cutByte`
 * (0 <= cutByte <= totalBytes), followed by a retry once disk space returns.
 */
export function simulateShortWriteCut(
  rows: UsageBatchRow[],
  cutByte: number,
  strategy: LedgerStrategy,
): SingleCutResult {
  const { bytes: batchBytes, spans } = buildSpans(rows);
  const totalBytes = batchBytes.length;
  const clampedCut = Math.max(0, Math.min(Math.floor(cutByte), totalBytes));

  if (rows.length === 0) {
    return {
      cutByte: 0,
      totalBytes: 0,
      strategy,
      expectedOutputs: [],
      readOutputs: [],
      exact: true,
      missingCount: 0,
      duplicateCount: 0,
      diskRaw: '',
      segments: [],
      pendingAfterFail: 0,
      notes: 'Empty batch: nothing to flush.',
    };
  }

  const attempt1Bytes = batchBytes.subarray(0, clampedCut);
  const hadShortWrite = clampedCut < totalBytes;
  const committedSpans = spans.filter((s) => s.jsonEnd <= clampedCut);
  const uncommittedSpans = spans.filter((s) => s.jsonEnd > clampedCut);

  // Split attempt 1 bytes into clean committed prefix vs torn trailing fragment.
  const committedPrefixEnd =
    committedSpans.length > 0
      ? Math.min(clampedCut, committedSpans[committedSpans.length - 1].lineEnd)
      : 0;
  const committedBytes = attempt1Bytes.subarray(0, committedPrefixEnd);
  const tornBytes = attempt1Bytes.subarray(committedPrefixEnd, clampedCut);

  const segments: DiskSegment[] = [];
  const diskChunks: Uint8Array[] = [];

  if (committedBytes.length > 0) {
    diskChunks.push(committedBytes);
    segments.push({ text: decoder.decode(committedBytes), kind: 'committed' });
  }
  if (tornBytes.length > 0) {
    diskChunks.push(tornBytes);
    segments.push({ text: decoder.decode(tornBytes), kind: 'torn' });
  }

  let pendingAfterFail = 0;
  let notes = '';

  if (strategy === 'upstream') {
    // Upstream deletes every row from `pending` BEFORE calling `fs.appendFileSync`,
    // so ENOSPC drops all unwritten rows permanently and retry has nothing left to flush.
    pendingAfterFail = 0;
    if (!hadShortWrite) {
      notes = 'Full batch flushed without ENOSPC.';
    } else if (uncommittedSpans.length === 0) {
      notes =
        'All row JSON payloads reached disk before ENOSPC (only trailing newline was cut); next write without a newline guard would still corrupt the last line.';
    } else {
      notes = `Upstream drained pending before writing: ENOSPC at byte ${clampedCut}/${totalBytes} permanently dropped ${uncommittedSpans.length} row(s).`;
    }
  } else if (strategy === 'naive-retry') {
    // Naive retry keeps ALL rows in `pending` on any error and replays the entire batch
    // directly at EOF without byte-offset tracking or leading-newline isolation.
    if (hadShortWrite) {
      pendingAfterFail = rows.length;
      diskChunks.push(batchBytes);
      segments.push({ text: decoder.decode(batchBytes), kind: 'recovered' });
      notes = `Naive retry replayed all ${rows.length} rows directly after byte ${clampedCut} without span tracking or newline isolation.`;
    } else {
      pendingAfterFail = 0;
      notes = 'Full batch flushed without ENOSPC.';
    }
  } else {
    // Patched (#1843): commits only rows with `jsonEnd <= written`, keeps the rest in `pending`,
    // and checks the file's last byte before retry to prepend `\n` if EOF is not `0x0a`.
    pendingAfterFail = uncommittedSpans.length;
    if (uncommittedSpans.length > 0) {
      const needsLeadingNewline =
        clampedCut > 0 && attempt1Bytes[clampedCut - 1] !== 0x0a;
      if (needsLeadingNewline) {
        const nl = new Uint8Array([0x0a]);
        diskChunks.push(nl);
        segments.push({ text: '\n', kind: 'newline-guard' });
      }
      const retryBytes = concatBytes(uncommittedSpans.map((s) => s.lineBytes));
      diskChunks.push(retryBytes);
      segments.push({ text: decoder.decode(retryBytes), kind: 'recovered' });
      notes = needsLeadingNewline
        ? `Committed ${committedSpans.length} row(s) before ENOSPC, isolated non-newline EOF with leading '\\n', and recovered ${uncommittedSpans.length} remaining row(s).`
        : `Committed ${committedSpans.length} row(s) before ENOSPC and recovered ${uncommittedSpans.length} remaining row(s) with 0 duplicates.`;
    } else {
      notes = hadShortWrite
        ? 'All row JSON payloads reached disk before ENOSPC (jsonEnd <= written); pending cleared cleanly with 0 duplicates.'
        : 'Full batch flushed cleanly in a single write.';
    }
  }

  const diskBytes = concatBytes(diskChunks);
  const diskRaw = segments.map((s) => s.text).join('');
  const parsed = parseLedger(diskBytes);
  const stats = evaluateReadout(rows, parsed);

  return {
    cutByte: clampedCut,
    totalBytes,
    strategy,
    expectedOutputs: stats.expectedOutputs,
    readOutputs: stats.readOutputs,
    exact: stats.exact,
    missingCount: stats.missingCount,
    duplicateCount: stats.duplicateCount,
    diskRaw,
    segments,
    pendingAfterFail,
    notes,
  };
}

/**
 * Runs an exhaustive byte-offset chaos sweep across EVERY integer byte offset `0..totalBytes`.
 */
export function runByteOffsetSweep(
  rows: UsageBatchRow[],
  strategy: LedgerStrategy,
): ByteSweepSummary {
  const { totalBytes } = serializeBatch(rows);
  const totalOffsets = totalBytes + 1;
  let exactOffsets = 0;
  let missingOffsets = 0;
  let duplicateOffsets = 0;
  const failedSampleOffsets: number[] = [];

  for (let cut = 0; cut <= totalBytes; cut += 1) {
    const res = simulateShortWriteCut(rows, cut, strategy);
    if (res.exact) {
      exactOffsets += 1;
    } else {
      if (res.missingCount > 0) missingOffsets += 1;
      if (res.duplicateCount > 0) duplicateOffsets += 1;
      if (failedSampleOffsets.length < 12) {
        failedSampleOffsets.push(cut);
      }
    }
  }

  return {
    strategy,
    totalOffsets,
    exactOffsets,
    missingOffsets,
    duplicateOffsets,
    failedSampleOffsets,
  };
}
