import { spawn } from 'child_process';
import os from 'os';
import path from 'path';

export function artifactsDir(subdir) {
  const base = process.env.VERIFY_ARTIFACTS_DIR
    || path.join(os.tmpdir(), 'workout-tracker-verify');
  return path.join(base, subdir);
}

export function runNodeScript(repoRoot, scriptRelPath) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptRelPath], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    child.on('exit', (code) => resolve(code === 0));
  });
}

export function startViteServer({ repoRoot, port, env = {} }) {
  const viteBin = path.join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  return spawn(
    process.execPath,
    [viteBin, '--port', String(port), '--host', '127.0.0.1', '--strictPort', '--bypass-lock'],
    {
      cwd: repoRoot,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

export function stopViteServer(child) {
  if (!child || child.killed) return;
  try {
    child.kill('SIGTERM');
  } catch {
    try { child.kill(); } catch { /* ignore */ }
  }
}

export async function waitForServer(url, ms = 20000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}
