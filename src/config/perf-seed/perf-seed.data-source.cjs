require('reflect-metadata');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { DataSource } = require('typeorm');
const {
  PerfDatasetCreateSeeder,
} = require('../../modules/conversation/infrastructure/seeds/perf-dataset-create.seeder');
const {
  perfSeedDataSourceOptions,
} = require('./perf-seed-data-source-options');

const config = JSON.parse(
  readFileSync(
    resolve(process.env.PERF_SEED_CONFIG ?? '.perf-seed-private/config.json'),
    'utf8',
  ),
);

// The original CLI imports this as CommonJS without changing package.json.
exports.PerfSeedDataSource = new DataSource({
  ...perfSeedDataSourceOptions(config),
  seeds: [PerfDatasetCreateSeeder],
  seedTracking: false,
});
