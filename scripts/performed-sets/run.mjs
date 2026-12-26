#!/usr/bin/env node
/**
 * Pure checks plus Playwright E2E for performed-sets.
 * Usage: node scripts/performed-sets/run.mjs
 */

import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { runNodeScript, startViteServer, stopViteServer, waitForServer } from '../lib/test-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const PORT = 5209;

function runE2EScript(url) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/performed-sets/e2e.mjs'], {
      cwd: repoRoot,
      env: { ...process.env, VERIFY_BASE_URL: url },
      stdio: 'inherit',
    });
    child.on('exit', (code) => resolve(code === 0));
  });
}

async function main() {
  const pureOk = await runNodeScript(repoRoot, 'scripts/performed-sets/pure-checks.mjs');
  const dev = startViteServer({ repoRoot, port: PORT, env: { VITE_TEST_HOOKS: '1' } });
  let e2eOk = false;
  let serverLog = '';
  dev.stdout.on('data', (chunk) => { serverLog += chunk.toString(); });
  dev.stderr.on('data', (chunk) => { serverLog += chunk.toString(); });
  try {
    const url = `http://127.0.0.1:${PORT}/workout-tracker-app/`;
    const up = await waitForServer(url);
    if (!up) throw new Error(`dev server did not start\n${serverLog}`);
    e2eOk = await runE2EScript(url);
  } finally {
    stopViteServer(dev);
  }

  if (!pureOk || !e2eOk) {
    console.error(`\nVerification FAILED: pure=${pureOk}, e2e=${e2eOk}`);
    process.exit(1);
  }
  console.log('\nAll performed-sets checks passed.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
