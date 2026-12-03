import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import type { DataSourceOptions } from 'typeorm';
import { invariant } from './perf-seed-specification';
import { targetFingerprint, type PerfConfig } from './perf-seed-runtime';
import { serviceName } from './perf-seed-registry';

export function perfSeedDataSourceOptions(
  config: PerfConfig,
): DataSourceOptions {
  const env = parseEnv(readFileSync(resolve('.env'), 'utf8'));
  const url = process.env.DATABASE_URL ?? env.DATABASE_URL;
  invariant(url, 'DATABASE_URL missing');
  invariant(
    config.targetConfirmed &&
      targetFingerprint(url) === config.expectedDatabaseFingerprint,
    'Database target fingerprint not confirmed',
  );
  return {
    type: 'postgres',
    url,
    ssl: config.ssl
      ? { rejectUnauthorized: config.rejectUnauthorized !== false }
      : false,
    entities: [],
    subscribers: [],
    migrations: [],
    synchronize: false,
    migrationsRun: false,
    dropSchema: false,
    logging: false,
    extra: {
      statement_timeout: 30000,
      application_name: 'rentify-perf-seed-' + serviceName,
    },
  };
}
