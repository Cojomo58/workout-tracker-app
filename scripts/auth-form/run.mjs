#!/usr/bin/env node
/**
 * Starts two dev servers and checks the auth form.
 * The first leaves VITE_ALLOW_SIGNUP unset. The second sets it to true.
 * Usage: node scripts/auth-form/run.mjs
 */

import path from 'path';
import { fileURLToPath } from 'url';
import { artifactsDir, startViteServer, stopViteServer, waitForServer } from '../lib/test-server.mjs';
import { runE2E } from './e2e.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const CLOSED_PORT = 5213;
const OPEN_PORT = 5214;

const SUPABASE_URL = 'https://auth-form-test.supabase.co';
const SUPABASE_ANON_KEY = 'test-anon-key-not-a-secret';

function serverEnv(allowSignup) {
  const env = {
    VITE_TEST_HOOKS: '1',
    VITE_SUPABASE_URL: SUPABASE_URL,
    VITE_SUPABASE_ANON_KEY: SUPABASE_ANON_KEY,
  };
  if (allowSignup) env.VITE_ALLOW_SIGNUP = 'true';
  return env;
}

async function main() {
  const prevSignup = process.env.VITE_ALLOW_SIGNUP;
  delete process.env.VITE_ALLOW_SIGNUP;
  const closed = startViteServer({ repoRoot, port: CLOSED_PORT, env: serverEnv(false) });
  const open = startViteServer({ repoRoot, port: OPEN_PORT, env: serverEnv(true) });
  if (prevSignup !== undefined) process.env.VITE_ALLOW_SIGNUP = prevSignup;

  let closedLog = '';
  let openLog = '';
  closed.stdout.on('data', (chunk) => { closedLog += chunk.toString(); });
  closed.stderr.on('data', (chunk) => { closedLog += chunk.toString(); });
  open.stdout.on('data', (chunk) => { openLog += chunk.toString(); });
  open.stderr.on('data', (chunk) => { openLog += chunk.toString(); });

  let results = [];
  try {
    const closedURL = `http://127.0.0.1:${CLOSED_PORT}/workout-tracker-app/`;
    const openURL = `http://127.0.0.1:${OPEN_PORT}/workout-tracker-app/`;
    const up = await Promise.all([waitForServer(closedURL), waitForServer(openURL)]);
    if (!up[0] || !up[1]) {
      throw new Error(`dev server did not start\nclosed:\n${closedLog}\nopen:\n${openLog}`);
    }
    results = await runE2E({
      closedURL,
      openURL,
      screenshotDir: artifactsDir('auth-form'),
    });
  } finally {
    stopViteServer(closed);
    stopViteServer(open);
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
