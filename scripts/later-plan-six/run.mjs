#!/usr/bin/env node
/**
 * Runs pure + Playwright verification for later-plan-six.
 * Usage: node scripts/later-plan-six/run.mjs
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { runNodeScript, startViteServer, stopViteServer, waitForServer } from '../lib/test-server.mjs';
import { runE2E } from './e2e-checks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const PORT = 5199;

async function main() {
  const pureOk = await runNodeScript(repoRoot, 'scripts/later-plan-six/pure-checks.mjs');
  const dev = startViteServer({ repoRoot, port: PORT, env: { VITE_TEST_HOOKS: '1' } });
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

  const outPath = path.join(repoRoot, 'scripts/later-plan-six/last-run.json');
  fs.writeFileSync(outPath, JSON.stringify({ pureOk, e2eResults, at: new Date().toISOString() }, null, 2));

  const e2eFailed = e2eResults.filter((r) => !r.pass);
  if (!pureOk || e2eFailed.length) {
    console.error(`\nVerification FAILED: pure=${pureOk}, e2e failures=${e2eFailed.length}`);
    process.exit(1);
  }
  console.log('\nAll later-plan-six checks passed.');
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
