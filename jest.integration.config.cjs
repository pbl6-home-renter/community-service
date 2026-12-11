const base = require('./jest.config.cjs');

/** PostgreSQL tests use real Nest decorators, repositories and transactions. */
module.exports = {
  ...base,
  roots: ['<rootDir>/test/integration'],
  moduleNameMapper: {
    '^(shared|modules|config|database)/(.*)$': '<rootDir>/src/$1/$2',
  },
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      { tsconfig: '<rootDir>/test/tsconfig.integration.json' },
    ],
  },
};
