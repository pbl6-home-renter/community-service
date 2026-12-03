import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Run on the actual deployment host through an already-authorized transport.
async function main(): Promise<void> {
  const host = process.argv[2];
  if (!['edge', 'internal'].includes(host))
    throw new Error('Specify actual host: edge|internal');
  const exec = promisify(execFile);
  const running = await exec('docker', ['ps', '--format', '{{.Names}}'], {
    timeout: 15000,
  });
  const names = running.stdout.trim().split('\n').filter(Boolean);
  const result = await exec(
    'docker',
    ['stats', '--no-stream', '--format', '{{json .}}'],
    { timeout: 15000 },
  );
  const rows = result.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(
      (line) =>
        JSON.parse(line) as { ID: string; Name: string; MemPerc: string },
    );
  if (
    !names.length ||
    names.length !== rows.length ||
    !names.every((name) => rows.some((r) => r.Name === name))
  )
    throw new Error('Incomplete docker container inventory');
  process.stdout.write(
    JSON.stringify({
      host,
      observedAt: new Date().toISOString(),
      complete: true,
      containers: rows.map((r) => ({
        id: r.ID,
        name: r.Name,
        memoryPercent: Number(r.MemPerc.replace('%', '')),
        running: true,
      })),
    }) + '\n',
  );
}
void main().catch(() => {
  process.stderr.write('Container RAM monitoring unavailable\n');
  process.exitCode = 1;
});
