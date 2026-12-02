import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

it('signs OAuth assertions, shares cached access tokens and handles auth rejection safely', () => {
  const output = execFileSync(
    process.execPath,
    [
      '--require',
      'ts-node/register/transpile-only',
      '--require',
      'tsconfig-paths/register',
      resolve('test/support/fcm-oauth-smoke.ts'),
    ],
    { encoding: 'utf8', timeout: 30000 },
  );
  expect(output).toContain('FCM OAuth passed');
}, 35000);
