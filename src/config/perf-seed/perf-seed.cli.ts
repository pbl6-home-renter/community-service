import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  openSync,
  closeSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';
import {
  manifestRead,
  planCreate,
  invariant,
  digest,
} from './perf-seed-specification';
import { planValidate } from './perf-seed-validation';
import {
  serviceName,
  ownedTables,
  perfSeeders,
  passwordPrepare,
} from './perf-seed-registry';
import {
  PerfSeedMonitor,
  monitoringWaived,
  sessionEnable,
  sessionDisable,
  schemaAudit,
  sideEffectsCheck,
  jsonSave,
  pause,
  targetFingerprint,
  type PerfConfig,
  type PerfReport,
  type PerfSession,
} from './perf-seed-runtime';
import { apiAcceptanceCheck } from './perf-seed-api-check';
import { perfSeedDataSourceOptions } from './perf-seed-data-source-options';

const logger = new Logger('PerfSeedCli');
async function seedersRun(source: DataSource): Promise<void> {
  for (const seeder of perfSeeders) await seeder.run(source);
}
function proofCheck(
  config: PerfConfig,
  specDigest: string,
  validation: Record<string, unknown>,
  names: string[],
): void {
  for (const name of names) {
    const file = resolve(config.runDirectory, name + '-proof.json');
    invariant(existsSync(file), 'Missing verified upstream proof: ' + name);
    const r = JSON.parse(readFileSync(file, 'utf8')) as PerfReport;
    invariant(
      r.completeSQL === true &&
        r.specDigest === specDigest &&
        r.apiBase === config.apiBase &&
        r.planDigest === digest(validation.tableDigests),
      'Incomplete upstream proof or mismatching manifest: ' + name,
    );
    invariant(
      r.userReferenceDigest === validation.userReferenceDigest &&
        r.tenancyReferenceDigest === validation.tenancyReferenceDigest,
      'Cross-service reference digest mismatch: ' + name,
    );
  }
}
export async function perfSeedRun(
  mode = process.argv[2] ?? 'dry-run',
  configFile = process.argv[3] ?? '.perf-seed-private/config.json',
): Promise<void> {
  const report: PerfReport = {
    service: serviceName,
    mode,
    specDigest: '',
    apiBase: '',
    databaseFingerprint: '',
    startedAt: new Date().toISOString(),
    status: 'RUNNING',
    tables: {},
  };
  let source: DataSource | undefined;
  let lock: number | undefined;
  let lockFile: string | undefined;
  try {
    invariant(
      [
        'plan',
        'check-opt-in',
        'dry-run',
        'apply',
        'verify',
        'reconcile',
        'api-check',
      ].includes(mode),
      'Mode must be plan|check-opt-in|dry-run|apply|verify|reconcile|api-check; set PERF_SEED_MODE when using seed:run',
    );
    if (mode === 'check-opt-in') {
      await seedersRun(Object.freeze({}) as DataSource);
      report.status = 'DEFAULT_SEED_OPT_IN_VERIFIED';
      return;
    }
    const manifest = manifestRead(),
      plan = planCreate(manifest),
      validation = planValidate(plan, manifest);
    report.specDigest = digest(manifest);
    report.apiBase = manifest.apiBase;
    report.planValidation = validation;
    report.planDigest = digest(validation.tableDigests);
    report.userReferenceDigest = validation.userReferenceDigest;
    report.tenancyReferenceDigest = validation.tenancyReferenceDigest;
    if (mode === 'plan') {
      report.status = 'PLAN_VALIDATED';
      return;
    }
    const config = JSON.parse(
      readFileSync(resolve(configFile), 'utf8'),
    ) as PerfConfig;
    invariant(
      config.apiBase === manifest.apiBase,
      'Config API differs from manifest',
    );
    invariant(
      !resolve(config.runDirectory).startsWith(resolve('.') + '/'),
      'Use an external private run directory, not another service repository',
    );
    mkdirSync(config.runDirectory, { recursive: true, mode: 0o700 });
    const receipt = resolve(config.runDirectory, 'manifest-digest.txt');
    if (existsSync(receipt))
      invariant(
        readFileSync(receipt, 'utf8').trim() === report.specDigest,
        'External run artifacts belong to a different specification',
      );
    else
      writeFileSync(receipt, report.specDigest + '\n', {
        mode: 0o600,
        flag: 'wx',
      });
    lockFile = resolve(config.runDirectory, 'runner.lock');
    lock = openSync(lockFile, 'wx', 0o600);
    if (mode === 'reconcile') {
      proofCheck(config, report.specDigest, validation, [
        'identity',
        'tenancy',
        'community',
      ]);
      report.status = 'CROSS_SERVICE_SQL_VERIFIED';
      return;
    }
    const monitor = new PerfSeedMonitor(config);
    if (monitoringWaived(config))
      report.monitoringWaiver = config.monitoringWaiver;
    if (mode === 'api-check') {
      if (serviceName === 'community') {
        source = await sourceConnect(config, report);
        const q = source.createQueryRunner();
        await q.connect();
        try {
          await q.query('BEGIN READ ONLY');
          report.r1 = await sideEffectsCheck(q, plan, true);
        } finally {
          await q.query('ROLLBACK');
          await q.release();
        }
      }
      let seedReady = true;
      try {
        proofCheck(config, report.specDigest, validation, [
          'identity',
          'tenancy',
          'community',
        ]);
      } catch {
        seedReady = false;
      }
      await apiAcceptanceCheck(config, manifest, plan, report, seedReady);
      report.status =
        report.apiAcceptancePassed === true ? 'API_PASSED' : 'API_INCOMPLETE';
      if (report.status !== 'API_PASSED') process.exitCode = 2;
      return;
    }
    source = await sourceConnect(config, report);
    await passwordPrepare(plan, config, source);
    const query = source.createQueryRunner();
    await query.connect();
    try {
      await query.query('BEGIN READ ONLY');
      report.schema = await schemaAudit(query, ownedTables);
      report.r1 = await sideEffectsCheck(
        query,
        plan,
        serviceName === 'community',
      );
    } finally {
      await query.query('ROLLBACK');
      await query.release();
    }
    const lastFile = resolve(config.runDirectory, 'last-commit.json');
    const lastCommit = existsSync(lastFile)
      ? (JSON.parse(readFileSync(lastFile, 'utf8')) as { at: number }).at
      : 0;
    const session: PerfSession = {
      source,
      plan,
      tables: ownedTables,
      config,
      report,
      phase: 'preflight',
      monitor,
      lastCommit,
    };
    sessionEnable(session);
    await seedersRun(source);
    report.sqlPreflight = 'PASS';
    report.monitoring = await monitor.probe();
    if (mode === 'dry-run') {
      report.status = monitoringWaived(config)
        ? 'PREFLIGHT_READY_WITH_USER_WAIVER'
        : (report.monitoring as { ready: boolean }).ready
          ? 'PREFLIGHT_READY'
          : 'PREFLIGHT_BLOCKED';
      return;
    }
    if (mode === 'apply') {
      invariant(
        config.targetConfirmed &&
          config.expectedDatabaseFingerprint === report.databaseFingerprint,
        'Database target not confirmed',
      );
      const now = Date.now();
      invariant(
        plan.messages.every(
          (r) =>
            now - Date.parse(r.created_at) >= 0 &&
            now - Date.parse(r.created_at) <= 60 * 86400000,
        ) &&
          plan.buildings.every(
            (r) =>
              now - Date.parse(r.created_at) >= 0 &&
              now - Date.parse(r.created_at) <= 90 * 86400000,
          ),
        'Manifest date window expired; do not replace already-seeded data',
      );
      invariant(
        (report.monitoring as { ready: boolean }).ready ||
          monitoringWaived(config),
        'R2 monitoring unavailable: no INSERT permitted',
      );
      proofCheck(
        config,
        report.specDigest,
        validation,
        serviceName === 'identity'
          ? []
          : serviceName === 'tenancy'
            ? ['identity']
            : ['identity', 'tenancy'],
      );
      session.phase = 'apply';
      report.seedStartedAt = new Date().toISOString();
      const seedWindowFile = resolve(config.runDirectory, 'seed-window.json');
      if (!existsSync(seedWindowFile))
        jsonSave(seedWindowFile, { from: report.seedStartedAt });
      await seedersRun(source);
      await pause(Math.max(0, 5000 - (Date.now() - session.lastCommit)));
      await monitor.waitSafe();
      report.seedFinishedAt = new Date().toISOString();
    }
    session.phase = 'verify';
    const errors: string[] = [];
    for (const seeder of perfSeeders) {
      try {
        await seeder.run(source);
      } catch (e) {
        errors.push(e instanceof Error ? e.message : 'SQL verification failed');
      }
    }
    invariant(errors.length === 0, errors.join('; '));
    report.completeSQL = true;
    report.status = 'SQL_VERIFIED';
    const q = source.createQueryRunner();
    await q.connect();
    try {
      await q.query('BEGIN READ ONLY');
      report.r1 = await sideEffectsCheck(q, plan, serviceName === 'community');
    } finally {
      await q.query('ROLLBACK');
      await q.release();
    }
    jsonSave(resolve(config.runDirectory, serviceName + '-proof.json'), {
      ...report,
      schema: undefined,
    });
    if (mode === 'apply') {
      report.status = 'SEEDED_SQL_VERIFIED_API_PENDING';
      if (serviceName === 'community') {
        proofCheck(config, report.specDigest, validation, [
          'identity',
          'tenancy',
          'community',
        ]);
        await apiAcceptanceCheck(config, manifest, plan, report, true);
        report.status =
          report.apiAcceptancePassed === true
            ? 'FINISHED'
            : 'ACCEPTANCE_INCOMPLETE';
        if (report.status !== 'FINISHED') process.exitCode = 2;
      }
    }
  } catch (error) {
    report.status = 'BLOCKED_OR_FAILED';
    const e = error as { code?: string; message?: string };
    report.error = e.code
      ? { code: e.code }
      : { message: e.message ?? 'Operation failed' };
    process.exitCode = 1;
  } finally {
    if (source) {
      sessionDisable(source);
      if (source.isInitialized) await source.destroy();
    }
    if (lock !== undefined) {
      closeSync(lock);
      if (lockFile) unlinkSync(lockFile);
    }
    report.finishedAt = new Date().toISOString();
    report.insertedThisRun = Object.values(report.tables).reduce(
      (n, t) => n + t.inserted,
      0,
    );
    const summary = { ...report };
    delete summary.schema;
    jsonSave(resolve('perf-seed/reports', mode + '-latest.json'), summary);
    if (report.schema)
      jsonSave(resolve('.perf-seed-private/schema-latest.json'), report.schema);
    logger.log(
      JSON.stringify({
        service: serviceName,
        status: report.status,
        inserted: report.insertedThisRun,
        report: 'perf-seed/reports/' + mode + '-latest.json',
      }),
    );
  }
}
async function sourceConnect(
  config: PerfConfig,
  report: PerfReport,
): Promise<DataSource> {
  const source = new DataSource(perfSeedDataSourceOptions(config));
  invariant(
    source.options.type === 'postgres' && source.options.url,
    'DATABASE_URL missing',
  );
  report.databaseFingerprint = targetFingerprint(source.options.url);
  await source.initialize();
  return source;
}
if (require.main === module) void perfSeedRun();
