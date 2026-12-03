import type { DataSource } from 'typeorm';
import type { Seeder } from 'typeorm-extension';
import { perfSeedRun } from 'config/perf-seed/perf-seed.cli';
import { serviceName } from 'config/perf-seed/perf-seed-registry';

export class PerfDatasetCreateSeeder implements Seeder {
  readonly track = false;

  async run(dataSource: DataSource): Promise<void> {
    if (
      dataSource.options?.extra?.application_name !==
      'rentify-perf-seed-' + serviceName
    )
      return;

    await perfSeedRun(
      process.env.PERF_SEED_MODE ?? 'apply',
      process.env.PERF_SEED_CONFIG ?? '.perf-seed-private/config.json',
    );
    if (process.exitCode)
      throw new Error(
        'Perf seed incomplete or failed; inspect perf-seed/reports for details',
      );
  }
}
