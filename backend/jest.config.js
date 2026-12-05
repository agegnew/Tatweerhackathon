/** Backend tests: *.spec.ts. Integration specs use a disposable PostgreSQL/PostGIS database per file. */
const fs = require('fs');
const swcrc = JSON.parse(fs.readFileSync(`${__dirname}/.swcrc`, 'utf8'));
delete swcrc.$schema;

module.exports = {
  // Forward slashes: on Windows a '\.' in the path (e.g. .claude worktrees) would be read as a regex escape.
  rootDir: __dirname.replace(/\\/g, '/'),
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/**/*.spec.ts', '<rootDir>/tests/**/*.spec.ts'],
  transform: { '^.+\\.ts$': ['@swc/jest', swcrc] },
  moduleFileExtensions: ['ts', 'js', 'json'],
  globalSetup: '<rootDir>/tests/support/global-setup.ts',
  setupFiles: ['<rootDir>/tests/support/env.ts'],
  testTimeout: 60000,
  maxWorkers: '50%',
};
