export type Mode = 'upstream' | 'patched';

export interface StoredConnector {
  name: string;
  service: string;
  source: 'recipe' | 'registry' | 'url';
  email?: string;
  account?: string;
  keys: string[];
  tokenCachePath?: string;
  pendingSignin?: boolean;
}

export interface AddAttempt {
  mode: Mode;
  channel: 'cli' | 'web';
  service: string;
  source: 'recipe' | 'registry' | 'url';
  email?: string;
  account?: string;
  suppliedKeys?: Record<string, string>;
  collidingIndex?: number;
  existing: StoredConnector[];
}

export interface AddOutcome {
  ok: boolean;
  status: number;
  assignedName: string;
  message: string;
  storedKeys: string[];
  overwrittenConnector?: string;
  sharedTokenCacheWith?: string;
  missingAccount?: string[];
  after: StoredConnector[];
  mappedKeys: { from: string; to: string }[];
}

export interface ConnectorPreset {
  id: string;
  title: string;
  badge: string;
  summary: string;
  attempt: Omit<AddAttempt, 'mode'>;
}

const up = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]+/g, '_');

const slugAccount = (s: string): string =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

/** Suffix for a second account's own secret keys (`--account acme` -> `_ACME`). */
const accountSuffix = (account: string): string => `_${up(account)}`;

/** Colliding registry server prefixes (`weather` -> `weather-2` renames `MCP_WEATHER_*` to `MCP_WEATHER_2_*`). */
function collidedPrefixes(planName?: string): [string, string] | null {
  if (!planName || !/^.+-\d+$/.test(planName)) return null;
  const base = planName.replace(/-\d+$/, '');
  return [`MCP_${up(base)}_`, `MCP_${up(planName)}_`];
}

/**
 * Maps a form-supplied service key name (`LINEAR_API_KEY`, `MCP_WEATHER_TOKEN`) to the
 * connector's own vaulted key name when present in the plan.
 *
 * In `upstream` mode, colliding numbered registry servers (`weather-2`) are not mapped,
 * causing Web Connect to reject valid supplied keys with HTTP 400 (#6164 residual).
 */
export function accountKey(
  name: string,
  planKeys: string[],
  account?: string,
  planName?: string,
  mode: Mode = 'patched',
): string {
  if (planKeys.includes(name)) return name;
  if (mode === 'upstream') {
    if (!account) return name;
    const own = `${name}${accountSuffix(account)}`;
    return planKeys.includes(own) ? own : name;
  }
  if (account) {
    const own = `${name}${accountSuffix(account)}`;
    if (planKeys.includes(own)) return own;
  } else {
    const pfx = collidedPrefixes(planName);
    if (pfx && name.startsWith(pfx[0])) {
      const renamed = `${pfx[1]}${name.slice(pfx[0].length)}`;
      if (planKeys.includes(renamed)) return renamed;
    }
  }
  return name;
}

/**
 * Reverse-maps a connector's vaulted key name back to the service's form field key name.
 *
 * In `upstream` mode, colliding numbered registry server keys (`MCP_WEATHER_2_TOKEN`)
 * are not mapped back to `MCP_WEATHER_TOKEN` (#6164 residual).
 */
export function serviceKey(
  name: string,
  account?: string,
  planName?: string,
  mode: Mode = 'patched',
): string {
  if (mode === 'upstream') {
    const sfx = account ? accountSuffix(account) : '';
    return sfx && name.endsWith(sfx) && name.length > sfx.length
      ? name.slice(0, -sfx.length)
      : name;
  }
  if (account) {
    const sfx = accountSuffix(account);
    if (name.endsWith(sfx) && name.length > sfx.length) {
      return name.slice(0, -sfx.length);
    }
  } else {
    const pfx = collidedPrefixes(planName);
    if (pfx && name.startsWith(pfx[1])) {
      return `${pfx[0]}${name.slice(pfx[1].length)}`;
    }
  }
  return name;
}

function cloneConnectors(list: StoredConnector[]): StoredConnector[] {
  return list.map((c) => ({ ...c, keys: [...c.keys] }));
}

function resolveAssignedName(attempt: AddAttempt, accountSlug: string): string {
  const svc = attempt.service.trim().toLowerCase();
  if (accountSlug) return `${svc}-${accountSlug}`;
  if (attempt.source === 'registry') {
    if (attempt.collidingIndex && attempt.collidingIndex >= 2) {
      return `${svc}-${attempt.collidingIndex}`;
    }
    const existingNames = new Set(attempt.existing.map((c) => c.name));
    const collision = attempt.existing.find((c) => c.name === svc && c.service !== svc);
    if (collision) {
      let idx = 2;
      while (existingNames.has(`${svc}-${idx}`)) idx += 1;
      return `${svc}-${idx}`;
    }
  }
  return svc;
}

function derivePlanKeys(
  attempt: AddAttempt,
  assignedName: string,
  accountSlug: string,
): string[] {
  const rawKeys = Object.keys(attempt.suppliedKeys ?? {});
  if (rawKeys.length === 0) {
    if (attempt.source === 'registry') {
      const pfx = collidedPrefixes(assignedName);
      if (!accountSlug && pfx) return [`${pfx[1]}TOKEN`];
      const baseKey = `MCP_${up(attempt.service)}_TOKEN`;
      return accountSlug ? [`${baseKey}${accountSuffix(accountSlug)}`] : [baseKey];
    }
    return [];
  }

  const pfx = !accountSlug && attempt.source === 'registry' ? collidedPrefixes(assignedName) : null;
  const sfx = accountSlug ? accountSuffix(accountSlug) : '';

  return rawKeys.map((k) => {
    if (sfx) {
      return k.endsWith(sfx) ? k : `${k}${sfx}`;
    }
    if (pfx && k.startsWith(pfx[0])) {
      return `${pfx[1]}${k.slice(pfx[0].length)}`;
    }
    return k;
  });
}

function tokenCacheFor(
  service: string,
  assignedName: string,
  existingSameService?: StoredConnector,
): string | undefined {
  if (service === 'ms365' || existingSameService?.tokenCachePath) {
    return `~/.dreamshift/connectors/${assignedName}/token-cache.json`;
  }
  return undefined;
}

/**
 * Simulates `taskdesk add` (CLI) and `POST /api/connectors/connect` (Web Connect)
 * under either `upstream` (`dreamshift@66388f5`) or `patched` behavior.
 */
export function simulateAddConnector(attempt: AddAttempt): AddOutcome {
  const svc = attempt.service.trim().toLowerCase();
  const accountSlug = attempt.account ? slugAccount(attempt.account) : '';
  const assignedName = resolveAssignedName(attempt, accountSlug);
  const afterBase = cloneConnectors(attempt.existing);

  const sameServiceAccounts = attempt.existing.filter((c) => c.service === svc);
  const accountNames = sameServiceAccounts.map((c) => c.name);
  const existingAtName = attempt.existing.find((c) => c.name === assignedName);
  const existingSameServiceAtName =
    existingAtName && existingAtName.service === svc ? existingAtName : undefined;

  const existingEmail = existingSameServiceAtName?.email?.trim() ?? '';
  const incomingEmail = attempt.email?.trim() ?? '';
  const emailConflict = Boolean(
    incomingEmail &&
      existingEmail &&
      existingEmail.toLowerCase() !== incomingEmail.toLowerCase(),
  );

  // 1) Guardrail checks for CLI vs Web Connect
  if (attempt.channel === 'cli') {
    if (!accountSlug && accountNames.length > 0 && !existingSameServiceAtName) {
      return {
        ok: false,
        status: 409,
        assignedName,
        message: `${svc} is connected already as ${accountNames.join(', ')}. Add another account with --account <short name>, like --account work.`,
        storedKeys: [],
        missingAccount: accountNames,
        after: afterBase,
        mappedKeys: [],
      };
    }

    if (attempt.mode === 'patched' && !accountSlug && emailConflict) {
      return {
        ok: false,
        status: 409,
        assignedName,
        message: `${svc} is connected already as ${assignedName} (${existingEmail}). Add another account with --account <short name>, like --account work.`,
        storedKeys: [],
        missingAccount: [assignedName],
        after: afterBase,
        mappedKeys: [],
      };
    }
  } else {
    // Web Connect (`server/routes/connectorcatalog.ts`)
    const working = sameServiceAccounts
      .filter((c) => !c.pendingSignin)
      .map((c) => c.name);

    if (accountSlug && working.includes(assignedName)) {
      return {
        ok: false,
        status: 400,
        assignedName,
        message: `You have an account named "${accountSlug}" of it already (${assignedName}): pick another name.`,
        storedKeys: [],
        missingAccount: accountNames,
        after: afterBase,
        mappedKeys: [],
      };
    }

    const webConflict =
      !accountSlug &&
      (working.includes(assignedName) ||
        (attempt.mode === 'patched' && emailConflict) ||
        (accountNames.length > 0 && !accountNames.includes(assignedName)));

    if (webConflict) {
      return {
        ok: false,
        status: 400,
        assignedName,
        message: `It is connected already as ${accountNames.join(', ')}. To add another account, give it a short name of its own.`,
        storedKeys: [],
        missingAccount: accountNames,
        after: afterBase,
        mappedKeys: [],
      };
    }
  }

  // 2) Secret key mapping (`accountKey` / `serviceKey`)
  const planKeys = derivePlanKeys(attempt, assignedName, accountSlug);
  const supplied = attempt.suppliedKeys ?? {};
  const mappedKeys: { from: string; to: string }[] = [];
  const vaulted = new Map<string, string>();

  for (const [k, rawVal] of Object.entries(supplied)) {
    const val = rawVal.trim();
    const mapped =
      attempt.channel === 'web'
        ? accountKey(k, planKeys, accountSlug || undefined, assignedName, attempt.mode)
        : accountKey(k, planKeys, accountSlug || undefined, assignedName, 'patched');
    if (mapped !== k) {
      mappedKeys.push({ from: k, to: mapped });
    }
    if (val) {
      vaulted.set(mapped, val);
    }
  }

  for (const k of vaulted.keys()) {
    if (planKeys.length > 0 && !planKeys.includes(k)) {
      return {
        ok: false,
        status: 400,
        assignedName,
        message: `${k} is not a key of ${assignedName}.`,
        storedKeys: [],
        after: afterBase,
        mappedKeys,
      };
    }
  }

  const missingPlanKeys = planKeys.filter((k) => !vaulted.has(k));
  if (missingPlanKeys.length > 0) {
    const formMissingKeys = missingPlanKeys.map((k) =>
      serviceKey(k, accountSlug || undefined, assignedName, attempt.mode),
    );
    return {
      ok: false,
      status: 400,
      assignedName,
      message: `${assignedName} needs ${missingPlanKeys.join(', ')} (form fields: ${formMissingKeys.join(', ')}).`,
      storedKeys: [],
      after: afterBase,
      mappedKeys,
    };
  }

  // 3) Persist connector & detect silent overwrites / shared token caches
  const storedKeys = planKeys.length > 0 ? [...planKeys] : [...vaulted.keys()];
  const newTokenCachePath = tokenCacheFor(
    svc,
    assignedName,
    existingSameServiceAtName ?? sameServiceAccounts[0],
  );

  const overwrittenConnector =
    existingSameServiceAtName && emailConflict
      ? existingSameServiceAtName.name
      : undefined;

  const sharedCacheOwner = newTokenCachePath
    ? attempt.existing.find(
        (c) =>
          c.tokenCachePath === newTokenCachePath &&
          (c.name !== assignedName || emailConflict),
      )
    : undefined;

  const nextConnector: StoredConnector = {
    name: assignedName,
    service: svc,
    source: attempt.source,
    ...(incomingEmail ? { email: incomingEmail } : existingSameServiceAtName?.email ? { email: existingSameServiceAtName.email } : {}),
    ...(accountSlug ? { account: accountSlug } : {}),
    keys: storedKeys,
    ...(newTokenCachePath ? { tokenCachePath: newTokenCachePath } : {}),
    pendingSignin: false,
  };

  const after = cloneConnectors(attempt.existing);
  const existingIdx = after.findIndex((c) => c.name === assignedName);
  if (existingIdx >= 0) {
    after[existingIdx] = nextConnector;
  } else {
    after.push(nextConnector);
  }

  let message: string;
  if (overwrittenConnector && sharedCacheOwner) {
    message = `SILENT OVERWRITE: ${assignedName} replaced ${existingEmail} with ${incomingEmail} and reused ${sharedCacheOwner.name}'s token cache (${newTokenCachePath}).`;
  } else if (overwrittenConnector) {
    message = `SILENT OVERWRITE: ${assignedName} replaced ${existingEmail} with ${incomingEmail} without requiring --account.`;
  } else if (mappedKeys.length > 0) {
    const pairs = mappedKeys.map((m) => `${m.from} -> ${m.to}`).join(', ');
    message = `Connected ${assignedName} cleanly (mapped ${pairs}).`;
  } else if (existingSameServiceAtName) {
    message = `Updated existing ${assignedName} account (${incomingEmail || existingEmail}) cleanly.`;
  } else {
    message = `Connected ${assignedName}${accountSlug ? ` as isolated account "${accountSlug}"` : ''} cleanly.`;
  }

  return {
    ok: true,
    status: 200,
    assignedName,
    message,
    storedKeys,
    ...(overwrittenConnector ? { overwrittenConnector } : {}),
    ...(sharedCacheOwner ? { sharedTokenCacheWith: sharedCacheOwner.name } : {}),
    after,
    mappedKeys,
  };
}

export const CONNECTOR_PRESETS: ConnectorPreset[] = [
  {
    id: 'cli-ms365-overwrite',
    title: 'CLI ms365: Silent Email Overwrite + Shared Token Cache',
    badge: '#6162 residual',
    summary:
      'Alice already connected ms365. Running taskdesk add ms365 --email bob@example.com without --account silently overwrites Alice and reuses her MS365 token cache on upstream.',
    attempt: {
      channel: 'cli',
      service: 'ms365',
      source: 'recipe',
      email: 'bob@example.com',
      existing: [
        {
          name: 'ms365',
          service: 'ms365',
          source: 'recipe',
          email: 'alice@example.com',
          keys: [],
          tokenCachePath: '~/.dreamshift/connectors/ms365/token-cache.json',
        },
      ],
    },
  },
  {
    id: 'web-ms365-pending-overwrite',
    title: 'Web Connect: Pending ms365 Account Takeover',
    badge: '#6162 residual',
    summary:
      'Alice started ms365 sign-in (pendingSignin: true). Because pending connectors are excluded from working, upstream Web Connect lets Bob overwrite Alice without an account label.',
    attempt: {
      channel: 'web',
      service: 'ms365',
      source: 'recipe',
      email: 'bob@example.com',
      existing: [
        {
          name: 'ms365',
          service: 'ms365',
          source: 'recipe',
          email: 'alice@example.com',
          keys: [],
          tokenCachePath: '~/.dreamshift/connectors/ms365/token-cache.json',
          pendingSignin: true,
        },
      ],
    },
  },
  {
    id: 'web-registry-weather-2',
    title: 'Web Connect: Colliding Registry weather-2 Key Rename 400',
    badge: '#6164 residual',
    summary:
      'A colliding MCP Registry entry is assigned weather-2 with plan key MCP_WEATHER_2_TOKEN. Upstream accountKey() ignores colliding prefixes and fails with HTTP 400.',
    attempt: {
      channel: 'web',
      service: 'weather',
      source: 'registry',
      collidingIndex: 2,
      suppliedKeys: {
        MCP_WEATHER_TOKEN: 'sk-weather-registry-02',
      },
      existing: [
        {
          name: 'weather',
          service: 'weather-legacy',
          source: 'registry',
          keys: ['MCP_WEATHER_TOKEN'],
        },
      ],
    },
  },
  {
    id: 'cli-linear-same-email',
    title: 'CLI linear: Same-Email Re-Add Allowed (Case-Insensitive)',
    badge: 'Invariant',
    summary:
      'Re-adding linear with ALICE@example.com (same user as alice@example.com) updates credentials in place cleanly in both upstream and patched.',
    attempt: {
      channel: 'cli',
      service: 'linear',
      source: 'recipe',
      email: 'ALICE@example.com',
      suppliedKeys: {
        LINEAR_API_KEY: 'lin_api_rotated_2026',
      },
      existing: [
        {
          name: 'linear',
          service: 'linear',
          source: 'recipe',
          email: 'alice@example.com',
          keys: ['LINEAR_API_KEY'],
        },
      ],
    },
  },
  {
    id: 'cli-ms365-isolated-work',
    title: 'CLI ms365: Properly Isolated --account work',
    badge: 'Invariant',
    summary:
      'Passing --account work creates ms365-work with its own isolated token cache path while preserving Alice’s ms365 connector untouched.',
    attempt: {
      channel: 'cli',
      service: 'ms365',
      source: 'recipe',
      email: 'bob@example.com',
      account: 'work',
      existing: [
        {
          name: 'ms365',
          service: 'ms365',
          source: 'recipe',
          email: 'alice@example.com',
          keys: [],
          tokenCachePath: '~/.dreamshift/connectors/ms365/token-cache.json',
        },
      ],
    },
  },
  {
    id: 'web-linear-second-account',
    title: 'Web Connect: Second Account Key Suffixing (--account acme)',
    badge: 'Invariant',
    summary:
      'Adding a second Linear account (acme) maps form field LINEAR_API_KEY to LINEAR_API_KEY_ACME without clobbering the first Linear connector.',
    attempt: {
      channel: 'web',
      service: 'linear',
      source: 'recipe',
      email: 'ops@acme.io',
      account: 'acme',
      suppliedKeys: {
        LINEAR_API_KEY: 'lin_api_acme_99',
      },
      existing: [
        {
          name: 'linear',
          service: 'linear',
          source: 'recipe',
          email: 'alice@example.com',
          keys: ['LINEAR_API_KEY'],
        },
      ],
    },
  },
];
