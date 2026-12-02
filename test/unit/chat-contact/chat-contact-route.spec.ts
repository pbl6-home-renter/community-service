import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

it('protects contact relations by service token and validates UUID before the query', () => {
  const output = execFileSync(
    process.execPath,
    [
      '--require',
      'ts-node/register/transpile-only',
      '--require',
      'tsconfig-paths/register',
      resolve('test/support/chat-contact-route-smoke.ts'),
    ],
    { encoding: 'utf8', timeout: 30000 },
  );
  expect(output).toContain('Internal contacts HTTP passed');
}, 35000);
