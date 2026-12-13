#!/usr/bin/env node
/**
 * Row level security check for public.user_data. Uses only the anon key.
 *
 * Reads VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY from the environment,
 * or from .env.local when a variable is unset. Refuses a key whose JWT role
 * is anything other than anon (including service_role).
 *
 * Signs up two throwaway users, then checks:
 *   1. User A reads 0 rows for user B's id.
 *   2. User A's upsert of user B's id fails, and B's row is unchanged.
 * User A must be able to read and upsert their own row, so a project that
 * rejects every write cannot pass.
 *
 * Deletes the probe rows for the users it created. Auth self-delete returns
 * 405 on this project, so the script prints each new auth user id and email
 * for removal in Authentication > Users. Emails use the prefix rls-verify-.
 *
 * Does not apply SQL. Compare supabase/schema.sql with the live catalog
 * before applying that file.
 *
 * Usage (from the repo root):
 *   node scripts/verify-rls.mjs
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] == null || process.env[key] === '') process.env[key] = value;
  }
}

function safeText(body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? '');
  return text
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '<redacted-jwt>')
    .slice(0, 300);
}

function jwtPayload(token) {
  const parts = String(token).split('.');
  if (parts.length < 2) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function requireAnonKey() {
  loadEnvFile(path.join(root, '.env.local'));
  const url = (process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
  const anon = process.env.VITE_SUPABASE_ANON_KEY || '';
  if (!url || !anon) {
    console.error('Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in the environment or .env.local.');
    process.exit(1);
  }
  const payload = jwtPayload(anon);
  const role = payload && payload.role;
  if (role !== 'anon') {
    console.error(`Refusing to run: the key role is ${role || 'not a JWT'}, and this check uses only the anon key.`);
    process.exit(1);
  }
  return { url, anon, host: new URL(url).host };
}

async function request(url, anon, token, method, apiPath, body, extraHeaders) {
  const headers = {
    apikey: anon,
    Authorization: `Bearer ${token || anon}`,
    Accept: 'application/json',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (extraHeaders) Object.assign(headers, extraHeaders);
  const res = await fetch(`${url}${apiPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return { status: res.status, body: parsed };
}

function assertUuid(id, label) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error(`${label} id is not a uuid`);
  }
}

async function signup(url, anon, label) {
  const email = `rls-verify-${label}-${crypto.randomBytes(3).toString('hex')}@example.com`;
  const password = `Rls!${crypto.randomBytes(12).toString('base64url')}`;
  const res = await request(url, anon, null, 'POST', '/auth/v1/signup', { email, password });
  const access = res.body && (res.body.access_token || res.body.session?.access_token);
  const user = res.body && (res.body.user || res.body.session?.user);
  if (res.status >= 400 || !access || !user?.id) {
    throw new Error(
      `Signup for ${label} did not return a session (${res.status} ${safeText(res.body)}). ` +
      'Email confirmation must be off so the anon key can sign the user in.'
    );
  }
  assertUuid(user.id, label);
  return { id: user.id, email, token: access };
}

async function upsertRow(url, anon, user, marker) {
  return request(url, anon, user.token, 'POST', '/rest/v1/user_data?on_conflict=id', {
    id: user.id,
    workout_logs: { rlsProbe: marker },
  }, { Prefer: 'resolution=merge-duplicates,return=representation' });
}

async function selectId(url, anon, user, id) {
  return request(
    url,
    anon,
    user.token,
    'GET',
    `/rest/v1/user_data?select=id,workout_logs&id=eq.${id}`
  );
}

async function deleteProbeRow(url, anon, user) {
  return request(
    url,
    anon,
    user.token,
    'DELETE',
    `/rest/v1/user_data?id=eq.${user.id}`,
    undefined,
    { Prefer: 'return=minimal' }
  );
}

function fail(message) {
  console.error(`fail: ${message}`);
  return false;
}

async function main() {
  const { url, anon, host } = requireAnonKey();
  console.log(`project: ${host}`);
  console.log('key role: anon');

  const created = [];
  let ok = true;
  try {
    const userA = await signup(url, anon, 'a');
    created.push(userA);
    const userB = await signup(url, anon, 'b');
    created.push(userB);
    console.log(`signed up user A ${userA.id}`);
    console.log(`signed up user B ${userB.id}`);

    const ownWrite = await upsertRow(url, anon, userA, 'a');
    if (ownWrite.status >= 400) {
      ok = fail(`user A could not upsert their own row (${ownWrite.status} ${safeText(ownWrite.body)})`);
    } else {
      console.log('pass: user A upserted their own row');
    }

    const seedB = await upsertRow(url, anon, userB, 'b');
    if (seedB.status >= 400) {
      ok = fail(`user B could not upsert their own row (${seedB.status} ${safeText(seedB.body)})`);
    }

    if (ok) {
      const ownRead = await selectId(url, anon, userA, userA.id);
      const ownRows = Array.isArray(ownRead.body) ? ownRead.body : null;
      if (ownRead.status !== 200 || !ownRows || ownRows.length !== 1) {
        ok = fail(`user A could not read their own row (${ownRead.status} ${safeText(ownRead.body)})`);
      } else {
        console.log('pass: user A read their own row');
      }

      const crossRead = await selectId(url, anon, userA, userB.id);
      const crossRows = Array.isArray(crossRead.body) ? crossRead.body : null;
      if (crossRead.status !== 200 || !crossRows) {
        ok = fail(`user A read of user B returned ${crossRead.status} ${safeText(crossRead.body)}`);
      } else if (crossRows.length !== 0) {
        ok = fail(`user A read ${crossRows.length} row(s) for user B`);
      } else {
        console.log('pass: user A read 0 rows for user B');
      }
    }

    if (ok) {
      const hijack = await request(url, anon, userA.token, 'POST', '/rest/v1/user_data?on_conflict=id', {
        id: userB.id,
        workout_logs: { rlsProbe: 'hijack' },
      }, { Prefer: 'resolution=merge-duplicates,return=representation' });
      if (hijack.status < 400) {
        ok = fail(`user A upsert of user B succeeded (${hijack.status})`);
      } else {
        console.log(`pass: user A upsert of user B failed (${hijack.status} ${safeText(hijack.body)})`);
      }

      const after = await selectId(url, anon, userB, userB.id);
      const rows = Array.isArray(after.body) ? after.body : null;
      const marker = rows && rows[0] && rows[0].workout_logs && rows[0].workout_logs.rlsProbe;
      if (after.status !== 200 || !rows || rows.length !== 1 || marker !== 'b') {
        ok = fail(`user B row after the rejected upsert was ${safeText(after.body)}`);
      } else {
        console.log('pass: user B row was unchanged');
      }
    }
  } catch (error) {
    ok = fail(error && error.message ? error.message : String(error));
  } finally {
    for (const user of created) {
      try {
        const deleted = await deleteProbeRow(url, anon, user);
        if (deleted.status >= 400) {
          ok = fail(`could not delete probe row for ${user.id} (${deleted.status} ${safeText(deleted.body)})`);
        } else {
          console.log(`deleted probe row for ${user.id}`);
        }
      } catch (error) {
        ok = fail(`could not delete probe row for ${user.id}: ${error.message}`);
      }
      console.log(`manual cleanup: delete auth user ${user.id} (${user.email})`);
    }
  }

  if (!ok) {
    console.error('RLS checks failed.');
    process.exit(1);
  }
  console.log('RLS checks passed.');
}

main().catch((error) => {
  console.error(`fail: ${error && error.message ? error.message : error}`);
  process.exit(1);
});
