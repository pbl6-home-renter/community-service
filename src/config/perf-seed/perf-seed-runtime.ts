import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs';
import { resolve, dirname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DataSource, QueryRunner } from 'typeorm';
import {
  digest,
  invariant,
  manifestRead,
  type SeedPlan,
  type SeedRow,
} from './perf-seed-specification';

export type PerfConfig = {
  apiBase: string;
  targetConfirmed: boolean;
  expectedDatabaseFingerprint: string;
  ssl: boolean;
  rejectUnauthorized?: boolean;
  runDirectory: string;
  passwordFile: string;
  passwordHashFile: string;
  rabbitmq: {
    url: string;
    envFile: string;
    userKey: string;
    passwordKey: string;
  };
  memoryHosts: { host: string; containers: string[]; command: string[] }[];
  deliveryLogCommand?: string[];
  maxWaitMs?: number;
  monitoringWaiver?: {
    scope: 'queue-and-ram-only';
    specDigest: string;
    authorizedBy: 'user';
    authorizedAt: string;
    reason: string;
  };
};
export type TableResult = {
  expected: number;
  totalBefore: number;
  seedBefore: number;
  matching: number;
  missing: number;
  inserted: number;
  finalSeed?: number;
  conflictingIds: string[];
  actualDigest?: string;
};
export type PerfReport = {
  service: string;
  mode: string;
  specDigest: string;
  apiBase: string;
  databaseFingerprint: string;
  startedAt: string;
  status: string;
  tables: Record<string, TableResult>;
  [key: string]: unknown;
};
export type PerfSession = {
  source: DataSource;
  plan: SeedPlan;
  tables: string[];
  config: PerfConfig;
  report: PerfReport;
  phase: 'preflight' | 'apply' | 'verify';
  monitor: PerfSeedMonitor;
  lastCommit: number;
};
export async function queryRows<T>(
  runner: QueryRunner,
  sql: string,
  parameters: unknown[] = [],
): Promise<T[]> {
  const result: unknown = await runner.query(sql, parameters);
  invariant(Array.isArray(result), 'Unexpected SQL result shape');
  return result as T[];
}
const sessions = new WeakMap<DataSource, PerfSession>();
const progressLogger = new Logger('PerfSeedProgress');
export function sessionEnable(s: PerfSession): void {
  sessions.set(s.source, s);
}
export function sessionDisable(s: DataSource): void {
  sessions.delete(s);
}
export function sessionGet(s: DataSource): PerfSession | undefined {
  return sessions.get(s);
}
export const pause = (ms: number): Promise<void> =>
  new Promise((r) => setTimeout(r, ms));
export function jsonSave(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}
export function targetFingerprint(url: string): string {
  const u = new URL(url);
  return createHash('sha256')
    .update(
      [
        u.hostname,
        u.port || '5432',
        decodeURIComponent(u.username),
        u.pathname,
      ].join('|'),
    )
    .digest('hex');
}
export function quoted(s: string): string {
  invariant(/^[a-z_]+$/.test(s), 'Unsafe SQL identifier');
  return '"' + s + '"';
}
const exec = promisify(execFile);
export async function monitoringCommand(
  command: string[] | undefined,
  env: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  invariant(command?.length, 'Monitoring command missing');
  try {
    const r = await exec(command[0], command.slice(1), {
      timeout: 20000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, ...env },
    });
    return JSON.parse(r.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(
      'Monitoring command failed or invalid JSON; no batch permitted',
    );
  }
}
export function monitoringWaived(config: PerfConfig): boolean {
  const waiver = config.monitoringWaiver;
  if (!waiver) return false;
  invariant(
    waiver.scope === 'queue-and-ram-only' &&
      waiver.authorizedBy === 'user' &&
      Number.isFinite(Date.parse(waiver.authorizedAt)) &&
      waiver.specDigest === digest(manifestRead()),
    'Invalid or expired-scope monitoring waiver',
  );
  return true;
}
export class PerfSeedMonitor {
  private high = false;
  private readonly stateFile: string;
  constructor(private readonly config: PerfConfig) {
    this.stateFile = resolve(config.runDirectory, 'ram-state.json');
    if (monitoringWaived(config)) return;
    if (existsSync(this.stateFile)) {
      const s = JSON.parse(readFileSync(this.stateFile, 'utf8')) as {
        apiBase: string;
        high: boolean;
      };
      invariant(
        s.apiBase === config.apiBase && typeof s.high === 'boolean',
        'Invalid RAM state or wrong target',
      );
      this.high = s.high;
    }
  }
  async queues(): Promise<{ empty: boolean; queues: unknown[] }> {
    const c = this.config.rabbitmq;
    invariant(c?.url && c.envFile, 'RabbitMQ monitoring config missing');
    const { parseEnv } = await import('node:util');
    const e = parseEnv(readFileSync(c.envFile, 'utf8'));
    invariant(e[c.userKey] && e[c.passwordKey], 'RabbitMQ credential missing');
    const get = async (p: string): Promise<unknown> => {
      const r = await fetch(c.url + p, {
        headers: {
          authorization:
            'Basic ' +
            Buffer.from(e[c.userKey] + ':' + e[c.passwordKey]).toString(
              'base64',
            ),
        },
        signal: AbortSignal.timeout(12000),
      });
      invariant(r.status === 200, `RabbitMQ monitoring HTTP ${r.status}`);
      return r.json();
    };
    const who = (await get('/api/whoami')) as { tags: string | string[] };
    invariant(
      (Array.isArray(who.tags) ? who.tags : who.tags.split(',')).some((t) =>
        ['administrator', 'monitoring'].includes(t.trim()),
      ),
      'Need visibility over all RabbitMQ vhosts',
    );
    const vhosts = (await get('/api/vhosts')) as { name: string }[];
    const qs = (await get('/api/queues')) as {
      name: string;
      vhost: string;
      state: string;
      messages: number;
      messages_ready: number;
      messages_unacknowledged: number;
    }[];
    const overview = (await get('/api/overview')) as {
      object_totals: { queues: number };
    };
    invariant(
      vhosts.length > 0 && overview.object_totals.queues === qs.length,
      'Incomplete queue inventory',
    );
    for (const q of qs) {
      invariant(
        vhosts.some((v) => v.name === q.vhost) &&
          ['running', 'idle'].includes(q.state),
        'Queue unavailable',
      );
      invariant(
        [q.messages, q.messages_ready, q.messages_unacknowledged].every(
          (n) => Number.isInteger(n) && n >= 0,
        ) && q.messages === q.messages_ready + q.messages_unacknowledged,
        'Missing queue counters',
      );
    }
    return {
      empty: qs.every((q) => q.messages === 0),
      queues: qs.map((q) => ({
        name: q.name,
        vhost: q.vhost,
        ready: q.messages_ready,
        unacked: q.messages_unacknowledged,
      })),
    };
  }
  async memory(): Promise<{ high: boolean; containers: unknown[] }> {
    const hosts = this.config.memoryHosts;
    invariant(
      hosts.some((h) => h.host === 'edge') &&
        hosts.some((h) => h.host === 'internal'),
      'Missing RAM monitoring on edge/internal',
    );
    const readings: {
      host: string;
      name: string;
      memoryPercent: number;
      observedAt: string;
    }[] = [];
    for (const h of hosts) {
      const r = (await monitoringCommand(h.command)) as {
        complete: boolean;
        host: string;
        observedAt: string;
        containers: { name: string; memoryPercent: number; running: boolean }[];
      };
      invariant(
        r.complete === true &&
          r.host === h.host &&
          r.containers.length > 0 &&
          h.containers.length > 0,
        'Incomplete RAM inventory',
      );
      invariant(
        h.containers.every((n) => r.containers.some((c) => c.name === n)),
        'Expected container missing',
      );
      const metricAge = Date.now() - Date.parse(r.observedAt);
      invariant(
        Number.isFinite(metricAge) && metricAge >= -10000 && metricAge <= 30000,
        'Stale RAM metrics',
      );
      for (const c of r.containers) {
        invariant(
          c.running === true &&
            Number.isFinite(c.memoryPercent) &&
            c.memoryPercent >= 0,
          'Invalid container metric',
        );
        if (c.memoryPercent > 85) {
          this.high = true;
          this.stateSave();
        }
        readings.push({
          host: h.host,
          name: c.name,
          memoryPercent: c.memoryPercent,
          observedAt: r.observedAt,
        });
      }
    }
    invariant(
      readings.every(
        (r) =>
          Date.now() - Date.parse(r.observedAt) >= -10000 &&
          Date.now() - Date.parse(r.observedAt) <= 30000,
      ),
      'Stale RAM metrics',
    );
    if (existsSync(this.stateFile)) {
      const state = JSON.parse(readFileSync(this.stateFile, 'utf8')) as {
        apiBase: string;
        high: boolean;
      };
      invariant(
        state.apiBase === this.config.apiBase &&
          typeof state.high === 'boolean',
        'Invalid RAM state',
      );
      this.high ||= state.high;
    }
    if (readings.some((r) => r.memoryPercent > 85)) this.high = true;
    if (this.high && readings.every((r) => r.memoryPercent < 70))
      this.high = false;
    this.stateSave();
    return { high: this.high, containers: readings };
  }
  private stateSave(): void {
    const temporary = this.stateFile + '.tmp';
    jsonSave(temporary, {
      apiBase: this.config.apiBase,
      high: this.high,
      observedAt: new Date().toISOString(),
    });
    renameSync(temporary, this.stateFile);
  }
  async probe(): Promise<{ ready: boolean; queues: unknown; memory: unknown }> {
    if (monitoringWaived(this.config))
      return {
        ready: false,
        queues: {
          status: 'WAIVED_NOT_CHECKED',
          reason: this.config.monitoringWaiver?.reason,
        },
        memory: {
          status: 'WAIVED_NOT_CHECKED',
          reason: this.config.monitoringWaiver?.reason,
        },
      };
    const [q, m] = await Promise.allSettled([this.queues(), this.memory()]);
    const error = (r: PromiseRejectedResult) => ({
      blocked:
        r.reason instanceof Error ? r.reason.message : 'Monitoring unavailable',
    });
    return {
      ready: q.status === 'fulfilled' && m.status === 'fulfilled',
      queues: q.status === 'fulfilled' ? q.value : error(q),
      memory: m.status === 'fulfilled' ? m.value : error(m),
    };
  }
  async waitSafe(): Promise<void> {
    if (monitoringWaived(this.config)) {
      appendFileSync(
        resolve(this.config.runDirectory, 'monitor.jsonl'),
        JSON.stringify({
          at: new Date().toISOString(),
          status: 'QUEUE_RAM_WAIVED_BY_USER',
          specDigest: this.config.monitoringWaiver?.specDigest,
        }) + '\n',
        { mode: 0o600 },
      );
      return;
    }
    const until = Date.now() + (this.config.maxWaitMs ?? 300000);
    for (;;) {
      const results = await Promise.allSettled([this.queues(), this.memory()]);
      const q = results[0],
        m = results[1];
      if (q.status === 'rejected') throw q.reason;
      if (m.status === 'rejected') throw m.reason;
      const safe = q.value.empty && !m.value.high;
      appendFileSync(
        resolve(this.config.runDirectory, 'monitor.jsonl'),
        JSON.stringify({
          at: new Date().toISOString(),
          safe,
          queues: q.value,
          memory: m.value,
        }) + '\n',
        { mode: 0o600 },
      );
      if (safe) return;
      invariant(Date.now() < until, 'R2 did not recover before timeout');
      await pause(5000);
    }
  }
}
export async function schemaAudit(
  q: QueryRunner,
  tables: string[],
): Promise<Record<string, unknown>> {
  const triggers = await queryRows<unknown>(
    q,
    "SELECT c.relname,t.tgname,pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace",
  );
  const rules = await queryRows<unknown>(
    q,
    "SELECT tablename,rulename,definition FROM pg_rules WHERE schemaname='public'",
  );
  invariant(
    triggers.length === 0 && rules.length === 0,
    'Custom DB trigger/rule detected: review before write',
  );
  const columns = await queryRows<unknown>(
    q,
    "SELECT table_name,column_name,data_type,udt_name,is_nullable,column_default,character_maximum_length FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[]) ORDER BY table_name,ordinal_position",
    [tables],
  );
  const constraints = await queryRows<unknown>(
    q,
    "SELECT conrelid::regclass::text AS table_name,conname,contype,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace='public'::regnamespace AND conrelid::regclass::text=ANY($1::text[])",
    [tables],
  );
  const indexes = await queryRows<unknown>(
    q,
    "SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename=ANY($1::text[])",
    [tables],
  );
  const migrations = await queryRows<unknown>(
    q,
    'SELECT id,name,timestamp::text FROM migrations ORDER BY id',
  );
  return {
    columns,
    constraints,
    indexes,
    migrations,
    triggers,
    rules,
    entityHooksDisabled: true,
    subscribersDisabled: true,
  };
}
async function databaseGuardsCheck(q: QueryRunner): Promise<void> {
  const [r] = await queryRows<{ triggers: number; rules: number }>(
    q,
    "SELECT (SELECT count(*)::int FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace) AS triggers, (SELECT count(*)::int FROM pg_rules WHERE schemaname='public') AS rules",
  );
  invariant(
    r.triggers === 0 && r.rules === 0,
    'Custom DB trigger/rule detected: no INSERT permitted',
  );
}
export function ownership(
  table: string,
  plan: SeedPlan,
): { sql: string; params: unknown[] } {
  const ids = plan[table].map((r) => r.id),
    users = plan.users.map((r) => r.id);
  if (table === 'users')
    return {
      sql: "id=ANY($1::uuid[]) OR email LIKE 'perf\\_%' ESCAPE '\\'",
      params: [ids],
    };
  if (table === 'messages')
    return {
      sql: 'id=ANY($1::uuid[]) OR conversation_id=ANY($2::uuid[])',
      params: [ids, plan.conversations.map((r) => r.id)],
    };
  if (table === 'conversations')
    return {
      sql: 'id=ANY($1::uuid[]) OR created_by_user_id=ANY($2::uuid[]) OR context_id=ANY($3::uuid[])',
      params: [
        ids,
        users,
        [...plan.buildings, ...plan.contracts].map((r) => r.id),
      ],
    };
  const key: Record<string, string> = {
    landlord_profiles: 'user_id',
    tenant_user_projections: 'user_id',
    buildings: 'landlord_id',
    rooms: 'landlord_id',
    contracts: 'landlord_id',
    contract_members: 'tenant_id',
    roommate_profiles: 'tenant_id',
    meter_readings: 'landlord_id',
    conversation_members: 'user_id',
    notifications: 'recipient_user_id',
    issue_reports: 'creator_id',
  };
  invariant(key[table], 'Unknown owned table');
  return {
    sql: `id=ANY($1::uuid[]) OR ${quoted(key[table])}=ANY($2::uuid[])`,
    params: [ids, users],
  };
}
async function matches(
  q: QueryRunner,
  table: string,
  rows: SeedRow[],
): Promise<{ id: string; present: boolean; differences: string[] }[]> {
  const columns = Object.keys(rows[0]);
  return queryRows<{ id: string; present: boolean; differences: string[] }>(
    q,
    `SELECT e.id,t.id IS NOT NULL AS present,array_remove(ARRAY[${columns.map((c) => `CASE WHEN t.${quoted(c)} IS DISTINCT FROM e.${quoted(c)} THEN '${c}' END`).join(',')}],NULL) AS differences FROM jsonb_populate_recordset(NULL::public.${quoted(table)},$1::jsonb) e LEFT JOIN public.${quoted(table)} t ON t.id=e.id`,
    [JSON.stringify(rows)],
  );
}
const natural: Record<string, string[][]> = {
  users: [['email'], ['phone']],
  landlord_profiles: [['user_id']],
  tenant_user_projections: [['user_id'], ['phone']],
  rooms: [['building_id', 'name']],
  contracts: [],
  contract_members: [['contract_id', 'tenant_id']],
  roommate_profiles: [['tenant_id']],
  conversations: [['direct_pair_key'], ['context_type', 'context_id']],
  conversation_members: [['conversation_id', 'user_id']],
  messages: [['conversation_id', 'sequence']],
  notifications: [['source_service', 'event_id', 'recipient_user_id']],
  meter_readings: [['room_id', 'type', 'period']],
};
export async function perfSeedTable(
  source: DataSource,
  table: string,
): Promise<void> {
  const s = sessionGet(source);
  if (!s) return;
  invariant(
    s.tables.includes(table),
    'Seeder tried writing a table outside its service',
  );
  const rows = s.plan[table],
    q = source.createQueryRunner();
  await q.connect();
  try {
    if (s.phase !== 'apply')
      await q.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const scope = ownership(table, s.plan);
    const owned = await queryRows<{ id: string }>(
      q,
      `SELECT id FROM public.${quoted(table)} WHERE ${scope.sql}`,
      scope.params,
    );
    const expected = new Set(rows.map((r) => String(r.id)));
    invariant(
      owned.every((r) => expected.has(r.id)),
      `Unexpected perf records outside manifest: ${table}`,
    );
    const state = await matches(q, table, rows);
    const conflicts = state.filter((r) => r.present && r.differences.length);
    invariant(
      !conflicts.length,
      `Manifest conflict ${table}: ${conflicts.map((r) => r.id + ' [' + r.differences.join(',') + ']').join(';')}`,
    );
    const total = (
      await queryRows<{ n: number }>(
        q,
        `SELECT count(*)::int n FROM public.${quoted(table)}`,
      )
    )[0].n;
    const result = (s.report.tables[table] ??= {
      expected: rows.length,
      totalBefore: total,
      seedBefore: owned.length,
      matching: state.filter((r) => r.present).length,
      missing: state.filter((r) => !r.present).length,
      inserted: 0,
      conflictingIds: [],
    });
    if (s.phase === 'preflight') {
      const columns = await queryRows<{
        column_name: string;
        is_nullable: string;
        column_default: string | null;
        character_maximum_length: number | null;
      }>(
        q,
        "SELECT column_name,is_nullable,column_default,character_maximum_length FROM information_schema.columns WHERE table_schema='public' AND table_name=$1",
        [table],
      );
      const keys = Object.keys(rows[0]);
      invariant(
        keys.every((k) => columns.some((c) => c.column_name === k)),
        `Unknown column: ${table}`,
      );
      invariant(
        columns.every(
          (c) =>
            c.is_nullable === 'YES' ||
            c.column_default !== null ||
            keys.includes(c.column_name),
        ),
        `Required column missing: ${table}`,
      );
      const checks = await queryRows<{ definition: string }>(
        q,
        "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid=$1::regclass AND contype='c'",
        ['public.' + table],
      );
      const invalid = [
        ...checks.map(
          (c) => '(' + c.definition.replace(/^CHECK\s*/, '') + ') IS FALSE',
        ),
        ...columns
          .filter((c) => c.is_nullable === 'NO' && keys.includes(c.column_name))
          .map((c) => quoted(c.column_name) + ' IS NULL'),
        ...columns
          .filter(
            (c) => c.character_maximum_length && keys.includes(c.column_name),
          )
          .map(
            (c) =>
              'length(' +
              quoted(c.column_name) +
              ')>' +
              c.character_maximum_length,
          ),
      ];
      const check = await queryRows<{ invalid: number }>(
        q,
        `SELECT count(*) FILTER(WHERE ${invalid.join(' OR ') || 'false'})::int AS invalid FROM jsonb_populate_recordset(NULL::public.${quoted(table)},$1::jsonb)`,
        [JSON.stringify(rows)],
      );
      invariant(
        check[0].invalid === 0,
        `Deployed CHECK/type validation failed: ${table}`,
      );
      for (const keys of natural[table] ?? []) {
        const duplicate = await queryRows<{ id: string }>(
          q,
          `SELECT e.id FROM jsonb_populate_recordset(NULL::public.${quoted(table)},$1::jsonb) e JOIN public.${quoted(table)} t ON ${keys.map((k) => `t.${quoted(k)}=e.${quoted(k)}`).join(' AND ')} WHERE e.id<>t.id LIMIT 1`,
          [JSON.stringify(rows)],
        );
        invariant(
          !duplicate.length,
          `Natural-key conflict: ${table}(${keys.join(',')})`,
        );
      }
      if (table === 'contracts') {
        const occupied = await queryRows<unknown>(
          q,
          "SELECT e.id FROM jsonb_populate_recordset(NULL::public.contracts,$1::jsonb) e JOIN contracts t ON t.room_id=e.room_id AND t.id<>e.id WHERE e.status='active' AND t.is_deleted=false AND (t.status='active' OR (t.status='terminated' AND t.lock_termination_cycle_id IS NOT NULL AND t.handover_completed_on IS NULL)) LIMIT 1",
          [JSON.stringify(rows)],
        );
        invariant(!occupied.length, 'Existing contract occupancy conflict');
      }
    } else if (s.phase === 'apply') {
      const existing = new Set(state.filter((r) => r.present).map((r) => r.id));
      const pending = rows.filter((r) => !existing.has(r.id));
      for (let n = 0; n < pending.length; n += 50) {
        await pause(Math.max(0, 5000 - (Date.now() - s.lastCommit)));
        await s.monitor.waitSafe();
        const batch = pending.slice(n, n + 50),
          cols = Object.keys(batch[0]).map(quoted).join(',');
        await q.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
        try {
          const lock = await queryRows<{ ok: boolean }>(
            q,
            "SELECT pg_try_advisory_xact_lock(hashtext('rentify-perf-seed-v1')) AS ok",
          );
          invariant(lock[0].ok, 'Another seed batch owns the database lock');
          await q.query(
            `LOCK TABLE public.${quoted(table)} IN ROW EXCLUSIVE MODE`,
          );
          await databaseGuardsCheck(q);
          invariant(
            (await matches(q, table, batch)).every((r) => !r.present),
            'Concurrent seed row appeared: rerun preflight',
          );
          const inserted = await queryRows<{ id: string }>(
            q,
            `INSERT INTO public.${quoted(table)} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::public.${quoted(table)},$1::jsonb) RETURNING id`,
            [JSON.stringify(batch)],
          );
          invariant(
            inserted.length === batch.length && inserted.length <= 50,
            'Unexpected batch size',
          );
          await q.query('COMMIT');
          s.lastCommit = Date.now();
          jsonSave(resolve(s.config.runDirectory, 'last-commit.json'), {
            at: s.lastCommit,
          });
          result.inserted += inserted.length;
          appendFileSync(
            resolve(s.config.runDirectory, 'batch-journal.jsonl'),
            JSON.stringify({
              at: new Date().toISOString(),
              service: s.report.service,
              table,
              ids: inserted.map((r) => r.id),
            }) + '\n',
            { mode: 0o600 },
          );
          jsonSave(resolve('perf-seed/reports/apply-progress.json'), s.report);
          if (
            result.inserted % 300 === 0 ||
            n + batch.length >= pending.length
          ) {
            progressLogger.log(
              JSON.stringify({
                service: s.report.service,
                table,
                seedRowsNow: result.seedBefore + result.inserted,
                expected: result.expected,
              }),
            );
          }
        } catch (error) {
          await q.query('ROLLBACK');
          throw error;
        }
      }
    } else {
      result.finalSeed = owned.length;
      invariant(
        state.every((r) => r.present) && owned.length === rows.length,
        `Missing seed rows: ${table}`,
      );
      const typed = await queryRows<{ row: SeedRow }>(
        q,
        `SELECT to_jsonb(e) AS row FROM jsonb_populate_recordset(NULL::public.${quoted(table)},$1::jsonb) e ORDER BY id`,
        [JSON.stringify(rows)],
      );
      result.actualDigest = digest(
        typed.map((r) =>
          table === 'users'
            ? { ...r.row, password: '@COMMON_PASSWORD_HASH@' }
            : r.row,
        ),
      );
    }
    if (s.phase !== 'apply') await q.query('ROLLBACK');
  } finally {
    if (s.phase !== 'apply') await q.query('ROLLBACK').catch(() => undefined);
    await q.release();
  }
}
export async function sideEffectsCheck(
  q: QueryRunner,
  plan: SeedPlan,
  community: boolean,
): Promise<Record<string, number>> {
  const ids = Object.values(plan)
    .flat()
    .map((r) => r.id);
  const outbox = await queryRows<{ n: number }>(
    q,
    "SELECT count(*)::int n FROM outbox_messages o WHERE to_jsonb(o)::text ~ 'perf_(tenant|landlord)_' OR EXISTS (SELECT 1 FROM regexp_matches(to_jsonb(o)::text,'([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})','g') AS x(ids) WHERE x.ids[1]=ANY($1::text[]))",
    [ids],
  );
  invariant(outbox[0].n === 0, 'Seed outbox events detected');
  if (!community) return { seedOutbox: 0 };
  const devices = await queryRows<{ n: number }>(
    q,
    'SELECT count(*)::int n FROM push_devices WHERE user_id=ANY($1::uuid[])',
    [plan.users.map((r) => r.id)],
  );
  const emails = await queryRows<{ n: number }>(
    q,
    "SELECT count(*)::int n FROM email_deliveries WHERE recipient_email LIKE 'perf\\_%' ESCAPE '\\'",
  );
  invariant(
    devices[0].n === 0 && emails[0].n === 0,
    'Perf push devices/email deliveries detected',
  );
  return { seedOutbox: 0, pushDevices: 0, emailDeliveries: 0 };
}
