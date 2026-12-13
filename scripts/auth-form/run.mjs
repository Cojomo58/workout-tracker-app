#!/usr/bin/env node
/**
 * Starts two dev servers and checks the auth form.
 * The first leaves VITE_ALLOW_SIGNUP unset. The second sets it to true.
 * Usage: node scripts/auth-form/run.mjs
 */

import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { runE2E } from './e2e.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const CLOSED_PORT = 5213;
const OPEN_PORT = 5214;

const SUPABASE_URL = 'https://auth-form-test.supabase.co';
const SUPABASE_ANON_KEY = 'test-anon-key-not-a-secret';

function serverEnv(allowSignup) {
  const env = {
    ...process.env,
    VITE_TEST_HOOKS: '1',
    VITE_SUPABASE_URL: SUPABASE_URL,
    VITE_SUPABASE_ANON_KEY: SUPABASE_ANON_KEY,
  };
  if (allowSignup) env.VITE_ALLOW_SIGNUP = 'true';
  else delete env.VITE_ALLOW_SIGNUP;
  return env;
}

function startDevServer(port, allowSignup) {
  return spawn('npx', ['vite', '--port', String(port), '--host', '127.0.0.1', '--strictPort'], {
    cwd: repoRoot,
    env: serverEnv(allowSignup),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
}

function stopDevServer(dev) {
  if (!dev?.pid) return;
  try {
    process.kill(-dev.pid, 'SIGTERM');
  } catch {
    dev.kill('SIGTERM');
  }
}

async function waitForServer(port, ms = 20000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/workout-tracker-app/`);
      if (res.ok) return true;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function main() {
  const closed = startDevServer(CLOSED_PORT, false);
  const open = startDevServer(OPEN_PORT, true);
  let closedLog = '';
  let openLog = '';
  closed.stdout.on('data', (chunk) => { closedLog += chunk.toString(); });
  closed.stderr.on('data', (chunk) => { closedLog += chunk.toString(); });
  open.stdout.on('data', (chunk) => { openLog += chunk.toString(); });
  open.stderr.on('data', (chunk) => { openLog += chunk.toString(); });

  let results = [];
  try {
    const up = await Promise.all([waitForServer(CLOSED_PORT), waitForServer(OPEN_PORT)]);
    if (!up[0] || !up[1]) {
      throw new Error(`dev server did not start\nclosed:\n${closedLog}\nopen:\n${openLog}`);
    }
    results = await runE2E({
      closedURL: `http://127.0.0.1:${CLOSED_PORT}/workout-tracker-app/`,
      openURL: `http://127.0.0.1:${OPEN_PORT}/workout-tracker-app/`,
      screenshotDir: '/opt/cursor/artifacts',
    });
  } finally {
    stopDevServer(closed);
    stopDevServer(open);
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\nE2E: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    console.error(`\nVerification FAILED: ${failed.length} check(s)`);
    process.exit(1);
  }
  console.log('\nAll auth-form checks passed.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
