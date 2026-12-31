// Runs promptfoo with npx, so its many packages are never installed on the live server.
// Everything stays on this PC: no usage data, no sharing, no remote generation.
import { spawnSync } from 'node:child_process';

const { status } = spawnSync(`npx --yes promptfoo@0.128.0 ${process.argv.slice(2).join(' ')}`, {
  shell: true,
  stdio: 'inherit',
  env: {
    ...process.env,
    PROMPTFOO_DISABLE_TELEMETRY: '1',
    PROMPTFOO_DISABLE_UPDATE: '1',
    PROMPTFOO_DISABLE_SHARING: '1',
    PROMPTFOO_DISABLE_REMOTE_GENERATION: '1',
  },
});
process.exit(status ?? 1);
