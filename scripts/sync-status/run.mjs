#!/usr/bin/env node
/**
 * Pure checks plus a browser pass for the sync status chip and signed-out banner.
 * Usage: node scripts/sync-status/run.mjs
 */

import path from 'path';
import { fileURLToPath } from 'url';
import { runNodeScript, startViteServer, stopViteServer, waitForServer } from '../lib/test-server.mjs';
import { runE2E } from './e2e.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const PORT = 5213;

async function main() {
  const pureOk = await runNodeScript(repoRoot, 'scripts/sync-status/pure-checks.mjs');
  const dev = startViteServer({
    repoRoot,
    port: PORT,
    env: {
      VITE_TEST_HOOKS: '1',
      VITE_SUPABASE_URL: 'https://stub.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
    },
  });
  let e2eResults = [];
  let serverLog = '';
  dev.stdout.on('data', (chunk) => { serverLog += chunk.toString(); });
  dev.stderr.on('data', (chunk) => { serverLog += chunk.toString(); });
  try {
    const url = `http://127.0.0.1:${PORT}/workout-tracker-app/`;
    const up = await waitForServer(url);
    if (!up) throw new Error(`dev server did not start\n${serverLog}`);
    process.env.VERIFY_BASE_URL = url;
    e2eResults = await runE2E();
  } finally {
    stopViteServer(dev);
  }

  const e2eFailed = e2eResults.filter((r) => !r.pass);
  console.log(`\nE2E: ${e2eResults.length - e2eFailed.length}/${e2eResults.length} passed`);
  if (!pureOk || e2eFailed.length) {
    console.error(`\nVerification FAILED: pure=${pureOk}, e2e failures=${e2eFailed.length}`);
    process.exit(1);
  }
  console.log('\nAll sync-status checks passed.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
