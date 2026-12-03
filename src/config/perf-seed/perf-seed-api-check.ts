import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  PerfSeedMonitor,
  monitoringWaived,
  pause,
  jsonSave,
  monitoringCommand,
  type PerfConfig,
  type PerfReport,
} from './perf-seed-runtime';
import {
  invariant,
  type SeedPlan,
  type SeedManifest,
} from './perf-seed-specification';

type Item = Record<string, unknown>;
type Reply = {
  status: number;
  body: {
    data?: Item[] | Record<string, unknown>;
    pagination?: {
      totalItems?: number;
      type?: string;
      hasNextPage?: boolean;
      nextCursor?: string | null;
    };
  };
};
type Check = {
  expected: unknown;
  status: string;
  results: unknown[];
  reason?: string;
};
export async function apiAcceptanceCheck(
  config: PerfConfig,
  m: SeedManifest,
  plan: SeedPlan,
  report: PerfReport,
  seedReady: boolean,
): Promise<void> {
  const expected: Record<number, unknown> = {
    1: '115 login HTTP 200',
    2: 300,
    3: 120,
    4: '10 per ward',
    5: '20 per landlord',
    6: '1 active per tenant',
    7: [9, 8, 7],
    8: '99 or 100',
    9: '3 per tenant',
    10: '100 messages / 15 conversations / 5 tenants',
    11: '50 notifications, 20 unread per tenant',
    12: '50 per landlord',
    13: '20 per landlord: 8/6/4/2',
    14: '0 push devices and no email/FCM sends',
    15: 'All RabbitMQ queues including ready/unacked and DLQ empty',
  };
  const checks: Record<number, Check> = Object.fromEntries(
    Object.entries(expected).map(([id, value]) => [
      id,
      { expected: value, status: 'NOT_RUN', results: [] },
    ]),
  );
  report.apiAcceptance = checks;
  const add = (id: number, ok: boolean, result: unknown) => {
    const c = checks[id];
    c.status = c.status === 'FAIL' || !ok ? 'FAIL' : 'PASS';
    c.results.push(result);
  };
  let lastRequest = 0,
    lastLogin = 0;
  const request = async (
    endpoint: string,
    params: Record<string, string | number> = {},
    token?: string,
    body?: Record<string, unknown>,
  ): Promise<Reply> => {
    await pause(Math.max(0, 650 - (Date.now() - lastRequest)));
    lastRequest = Date.now();
    const query = new URLSearchParams(
      Object.entries(params).map(([k, v]) => [k, String(v)]),
    ).toString();
    let r: Response;
    try {
      r = await fetch(
        config.apiBase + '/' + endpoint + (query ? '?' + query : ''),
        {
          method: body ? 'POST' : 'GET',
          headers: {
            ...(token ? { authorization: 'Bearer ' + token } : {}),
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(20000),
        },
      );
    } catch {
      throw new Error('API unavailable: ' + endpoint);
    }
    let result: Reply['body'];
    try {
      result = (await r.json()) as Reply['body'];
    } catch {
      result = {};
    }
    return { status: r.status, body: result };
  };
  const page = async (
    endpoint: string,
    params: Record<string, string | number> = {},
    token?: string,
  ): Promise<{
    http: number;
    total: number | null;
    rows: Item[];
    complete: boolean;
  }> => {
    const first = await request(endpoint, { pageSize: 100, ...params }, token),
      rows = Array.isArray(first.body.data) ? [...first.body.data] : [];
    if (first.status !== 200)
      return { http: first.status, total: null, rows, complete: false };
    if (first.body.pagination?.type === 'cursor') {
      let more = first.body.pagination.hasNextPage,
        cursor = first.body.pagination.nextCursor;
      const seen = new Set<string>();
      while (more) {
        if (!cursor || seen.has(cursor) || seen.size > 1000)
          return { http: 200, total: null, rows, complete: false };
        seen.add(cursor);
        const r = await request(
          endpoint,
          { pageSize: 100, ...params, cursor },
          token,
        );
        if (r.status !== 200 || !Array.isArray(r.body.data))
          return { http: r.status, total: null, rows, complete: false };
        rows.push(...r.body.data);
        more = r.body.pagination?.hasNextPage;
        cursor = r.body.pagination?.nextCursor;
      }
      return {
        http: 200,
        total: null,
        rows,
        complete:
          more === false && new Set(rows.map((r) => r.id)).size === rows.length,
      };
    }
    const total = first.body.pagination?.totalItems;
    if (!Number.isInteger(total))
      return { http: 200, total: null, rows, complete: false };
    invariant(Number(total) < 100000, 'Unexpected API total');
    for (let n = 2; n <= Math.ceil(Number(total) / 100); n++) {
      const r = await request(
        endpoint,
        { pageSize: 100, ...params, pageNo: n },
        token,
      );
      if (r.status !== 200 || !Array.isArray(r.body.data))
        return { http: r.status, total: Number(total), rows, complete: false };
      rows.push(...r.body.data);
    }
    return {
      http: 200,
      total: Number(total),
      rows,
      complete:
        rows.length === total &&
        new Set(rows.map((r) => r.id)).size === rows.length,
    };
  };
  const attempt = async (id: number, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      add(id, false, {
        error: e instanceof Error ? e.message : 'API check failed',
      });
    }
  };
  const ids: Record<string, Set<unknown>> = Object.fromEntries(
    Object.entries(plan).map(([t, rows]) => [
      t,
      new Set(rows.map((r) => r.id)),
    ]),
  );
  await attempt(2, async () => {
    const p = await page('buildings'),
      seed = p.rows.filter((r) => ids.buildings.has(r.id)).length;
    add(2, p.complete && p.total === 300 && seed === 300, {
      http: p.http,
      totalItems: p.total,
      seedItems: seed,
    });
  });
  await attempt(3, async () => {
    const p = await page('buildings', {
        'filter[province]': m.areas[0].provinceName,
      }),
      seed = p.rows.filter((r) => ids.buildings.has(r.id)).length;
    add(3, p.complete && p.total === 120 && seed === 120, {
      http: p.http,
      totalItems: p.total,
      seedItems: seed,
    });
  });
  for (const a of m.areas)
    await attempt(4, async () => {
      const p = await page('buildings', { 'filter[ward]': a.wardName }),
        seed = p.rows.filter((r) => ids.buildings.has(r.id)).length;
      add(4, p.complete && p.total === 10 && seed === 10, {
        ward: a.wardName,
        http: p.http,
        totalItems: p.total,
        seedItems: seed,
      });
    });
  try {
    const p = await page('rooms'),
      seed = p.rows.filter((r) => ids.rooms.has(r.id)).length;
    report.publicRooms = {
      http: p.http,
      totalItems: p.total,
      seedAvailable: seed,
      expectedSeedAvailable: 1400,
      status: p.complete && seed === 1400 ? 'PASS' : 'FAIL',
    };
  } catch {
    report.publicRooms = { status: 'NOT_RUN' };
  }
  const monitor = new PerfSeedMonitor(config);
  const probes = await monitor.probe();
  report.apiMonitoring = probes;
  if (!seedReady || (!probes.ready && !monitoringWaived(config))) {
    for (const id of [1, 5, 6, 7, 8, 9, 10, 11, 12, 13])
      checks[id].reason = !seedReady
        ? 'Verified SQL proofs for all three services are incomplete'
        : 'R2 unavailable; login writes refresh tokens';
  } else if (!existsSync(config.passwordFile)) {
    for (const id of [1, 5, 6, 7, 8, 9, 10, 11, 12, 13])
      checks[id].reason =
        'Common password unavailable; SQL seed is independent of authenticated API acceptance';
  } else {
    invariant(
      (statSync(config.passwordFile).mode & 0o077) === 0,
      'Password file must be private',
    );
    const password = readFileSync(config.passwordFile, 'utf8').trim();
    const from = new Date().toISOString();
    report.apiStartedAt = from;
    const users = [
      ...plan.users
        .filter((u) => u.role === 'tenant')
        .sort((a, b) => String(a.email).localeCompare(String(b.email))),
      ...plan.users
        .filter((u) => u.role === 'landlord')
        .sort((a, b) => String(a.email).localeCompare(String(b.email))),
    ];
    for (let index = 0; index < users.length; index++) {
      const user = users[index];
      await pause(Math.max(0, 7000 - (Date.now() - lastLogin)));
      await monitor.waitSafe();
      lastLogin = Date.now();
      const login = await request('auth/login', {}, undefined, {
        identifier: user.email,
        password,
        rememberMe: false,
      });
      const auth = Array.isArray(login.body.data) ? {} : login.body.data;
      const token = auth?.accessToken;
      add(1, login.status === 200 && typeof token === 'string', {
        email: user.email,
        http: login.status,
        tokenReturned: typeof token === 'string',
      });
      if (login.status === 200) {
        report.authRefreshTokensCreated =
          Number(report.authRefreshTokensCreated ?? 0) + 1;
        jsonSave(resolve(config.runDirectory, 'last-commit.json'), {
          at: Date.now(),
        });
      }
      if (typeof token !== 'string') continue;
      if (user.role === 'tenant') {
        const i = index + 1;
        await attempt(6, async () => {
          const p = await page('me/contracts', {}, token),
            active = p.rows.filter((c) => c.status === 'active');
          add(
            6,
            p.complete &&
              active.length === 1 &&
              active.every((c) => ids.contracts.has(c.id)),
            { tenant: i, totalItems: p.total, active: active.length },
          );
        });
        await attempt(9, async () => {
          const p = await page('conversations', {}, token),
            seed = p.rows.filter((c) => ids.conversations.has(c.id)).length;
          add(9, p.complete && p.total === 3 && seed === 3, {
            tenant: i,
            totalItems: p.total,
            seedItems: seed,
          });
          if (i <= 5)
            for (const c of p.rows)
              await attempt(10, async () => {
                const r = await request(
                    'messages',
                    { conversationId: String(c.id), pageSize: 100 },
                    token,
                  ),
                  rows = Array.isArray(r.body.data) ? r.body.data : [],
                  seq = rows
                    .map((x) => Number(x.sequence))
                    .sort((a, b) => a - b);
                add(
                  10,
                  r.status === 200 &&
                    rows.length === 100 &&
                    seq.every((n, j) => n === j + 1),
                  {
                    tenant: i,
                    conversationId: c.id,
                    http: r.status,
                    items: rows.length,
                  },
                );
              });
        });
        await attempt(11, async () => {
          const p = await page('notifications', {}, token),
            unread = p.rows.filter((n) => n.readAt === null),
            breakdown: Record<string, { total: number; unread: number }> = {};
          for (const n of p.rows) {
            const k = String(n.type);
            breakdown[k] ??= { total: 0, unread: 0 };
            breakdown[k].total++;
            if (n.readAt === null) breakdown[k].unread++;
          }
          const valid =
            breakdown.invoice?.total === 20 &&
            breakdown.invoice?.unread === 8 &&
            breakdown.issue?.total === 20 &&
            breakdown.issue?.unread === 8 &&
            breakdown.system?.total === 10 &&
            breakdown.system?.unread === 4;
          add(
            11,
            p.complete && p.rows.length === 50 && unread.length === 20 && valid,
            {
              tenant: i,
              totalItems: p.total,
              items: p.rows.length,
              unread: unread.length,
              breakdown,
            },
          );
        });
        if (i === 1)
          await attempt(8, async () => {
            const p = await page('roommate-profiles', {}, token),
              seed = p.rows.filter((r) =>
                ids.roommate_profiles.has(r.id),
              ).length;
            add(
              8,
              p.complete &&
                [99, 100].includes(Number(p.total)) &&
                seed === p.total,
              {
                totalItems: p.total,
                seedItems: seed,
                excludesSelf: !p.rows.some((r) => r.tenantId === user.id),
              },
            );
          });
      } else {
        const i = index - 99;
        await attempt(5, async () => {
          const p = await page('me/buildings', {}, token);
          add(5, p.complete && p.total === 20, {
            landlord: i,
            totalItems: p.total,
          });
        });
        if ([1, 6, 11].includes(i))
          await attempt(7, async () => {
            const p = await page('contracts', {}, token);
            add(7, p.complete && p.total === (i === 1 ? 9 : i === 6 ? 8 : 7), {
              landlord: i,
              totalItems: p.total,
            });
          });
        await attempt(12, async () => {
          const p = await page('meter-readings', {}, token);
          add(12, p.complete && p.total === 50, {
            landlord: i,
            totalItems: p.total,
          });
        });
        await attempt(13, async () => {
          const p = await page('issues', {}, token),
            counts: Record<string, number> = {};
          for (const r of p.rows) {
            const k = String(r.status);
            counts[k] = (counts[k] ?? 0) + 1;
          }
          add(
            13,
            p.complete &&
              p.total === 20 &&
              counts.open === 8 &&
              counts.in_progress === 6 &&
              counts.resolved === 4 &&
              counts.cancelled === 2,
            { landlord: i, totalItems: p.total, statuses: counts },
          );
        });
      }
    }
    await pause(5000);
    report.apiFinishedAt = new Date().toISOString();
  }
  const r1 = report.r1 as
    | { pushDevices?: number; emailDeliveries?: number; seedOutbox?: number }
    | undefined;
  const seedWindow = resolve(config.runDirectory, 'seed-window.json');
  const from = existsSync(seedWindow)
    ? (JSON.parse(readFileSync(seedWindow, 'utf8')) as { from: string }).from
    : (report.seedStartedAt ?? report.apiStartedAt);
  const to = report.apiFinishedAt ?? report.seedFinishedAt;
  if (
    r1?.pushDevices === 0 &&
    r1.emailDeliveries === 0 &&
    r1.seedOutbox === 0 &&
    typeof from === 'string' &&
    typeof to === 'string' &&
    config.deliveryLogCommand
  ) {
    await attempt(14, async () => {
      const log = await monitoringCommand(config.deliveryLogCommand, {
        PERF_SEED_LOG_FROM: from,
        PERF_SEED_LOG_TO: to,
      });
      add(
        14,
        log.complete === true &&
          log.from === from &&
          log.to === to &&
          log.emailSent === 0 &&
          log.fcmSent === 0,
        { sql: r1, logs: log },
      );
    });
  } else
    checks[14].reason =
      'Need current Community SQL safety evidence and complete email/FCM log window';
  if (monitoringWaived(config)) {
    checks[15].status = 'WAIVED';
    checks[15].reason =
      'Queue/RAM monitoring explicitly waived by user for this seed run';
  } else {
    try {
      const q = await monitor.queues();
      add(15, q.empty, q);
    } catch (e) {
      checks[15].reason =
        e instanceof Error ? e.message : 'RabbitMQ monitoring unavailable';
    }
  }
  for (const [id, n] of Object.entries({
    1: 115,
    4: 30,
    5: 15,
    6: 100,
    7: 3,
    9: 100,
    10: 15,
    11: 100,
    12: 15,
    13: 15,
  })) {
    const c = checks[Number(id)];
    if (c.status === 'PASS' && c.results.length !== n) {
      c.status = 'INCOMPLETE';
      c.reason = 'Not all required calls completed';
    }
  }
  report.apiAcceptancePassed = Object.values(checks).every(
    (c) => c.status === 'PASS',
  );
}
