/**
 * DOM checks for the auth modal: password-manager attributes, sign-up closed
 * unless VITE_ALLOW_SIGNUP=true, and the forgot-password request.
 * Requires a dev server with VITE_TEST_HOOKS=1 and dummy Supabase env.
 */

import { chromium } from 'playwright';
import { mkdir } from 'fs/promises';

function record(results, id, pass, observed) {
  results.push({ id, pass, observed });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${observed}`);
}

async function attrs(locator) {
  return locator.evaluate((el) => ({
    id: el.id,
    name: el.getAttribute('name'),
    type: el.getAttribute('type'),
    autoComplete: el.getAttribute('autocomplete'),
    passwordRules: el.getAttribute('passwordrules'),
  }));
}

async function openLogin(page, baseURL) {
  await page.goto(baseURL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const text = document.body?.innerText || '';
    return !text.includes('Syncing your workouts') && !text.includes('Checking sign-in');
  }, { timeout: 15000 });
  await page.waitForFunction(() => window.__wtTestHooks && window.__wtPure, { timeout: 10000 });
  await page.getByRole('button', { name: 'Login' }).click();
  await page.waitForSelector('#auth-login-form');
}

function wireAuth(page, calls) {
  return page.route('**/auth/v1/**', async (route) => {
    const req = route.request();
    calls.push({ url: req.url(), method: req.method(), body: req.postData() });
    if (req.url().includes('/auth/v1/recover')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ msg: 'blocked-by-test' }),
    });
  });
}

async function runClosed(baseURL, screenshotDir) {
  const results = [];
  const calls = [];
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => {
    localStorage.setItem('onboarding-complete', 'true');
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.log('PAGEERROR', err.message));
  await wireAuth(page, calls);

  try {
    await openLogin(page, baseURL);

    const flag = await page.evaluate(() => window.__wtPure.isSignupAllowed());
    record(results, 'signup-flag-off', flag === false, `isSignupAllowed=${flag}`);

    const email = await attrs(page.locator('#auth-email'));
    const password = await attrs(page.locator('#auth-password'));
    const formMeta = await page.locator('#auth-login-form').evaluate((form) => ({
      method: (form.getAttribute('method') || '').toLowerCase(),
      containsEmail: form.contains(document.getElementById('auth-email')),
      containsPassword: form.contains(document.getElementById('auth-password')),
      emailLabel: !!form.querySelector('label[for="auth-email"]'),
      passwordLabel: !!form.querySelector('label[for="auth-password"]'),
    }));
    const loginOk = email.name === 'email'
      && email.type === 'email'
      && email.autoComplete === 'username'
      && password.name === 'password'
      && password.type === 'password'
      && password.autoComplete === 'current-password'
      && formMeta.method === 'post'
      && formMeta.containsEmail
      && formMeta.containsPassword
      && formMeta.emailLabel
      && formMeta.passwordLabel;
    record(
      results,
      'login-attributes',
      loginOk,
      `email=${JSON.stringify(email)} password=${JSON.stringify(password)} form=${JSON.stringify(formMeta)}`,
    );

    const signupToggle = await page.getByRole('button', { name: /^Sign up$/ }).count();
    const noAccount = await page.getByText('No account?').count();
    record(results, 'signup-link-hidden', signupToggle === 0 && noAccount === 0, `signUpButtons=${signupToggle} noAccount=${noAccount}`);

    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true });
      await page.locator('#auth-login-form').locator('..').screenshot({ path: `${screenshotDir}/auth-login-form.png` });
    }

    // A manager that writes input.value and clicks Sign In, without an input event.
    await page.evaluate(() => {
      const emailEl = document.getElementById('auth-email');
      const passwordEl = document.getElementById('auth-password');
      emailEl.value = 'filled@example.com';
      passwordEl.value = 'filled-secret';
    });
    const beforeToken = calls.length;
    await page.locator('#auth-login-form button[type="submit"]').click();
    await page.waitForSelector('#auth-error');
    const tokenCall = calls.slice(beforeToken).find((c) => c.url.includes('/token?grant_type=password'));
    let tokenEmail = '';
    let tokenPassword = '';
    try {
      const body = JSON.parse(tokenCall?.body || '{}');
      tokenEmail = body.email;
      tokenPassword = body.password;
    } catch { /* leave blank */ }
    record(
      results,
      'manager-fill-submitted',
      tokenEmail === 'filled@example.com' && tokenPassword === 'filled-secret',
      `tokenCalls=${tokenCall ? 1 : 0} email=${tokenEmail} passwordMatched=${tokenPassword === 'filled-secret'}`,
    );

    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await page.waitForSelector('#auth-reset-form');
    const resetEmail = await attrs(page.locator('#auth-reset-email'));
    const resetMeta = await page.locator('#auth-reset-form').evaluate((form) => ({
      method: (form.getAttribute('method') || '').toLowerCase(),
      hasPassword: !!form.querySelector('input[type="password"]'),
      label: !!form.querySelector('label[for="auth-reset-email"]'),
    }));
    const resetOk = resetEmail.name === 'email'
      && resetEmail.type === 'email'
      && resetEmail.autoComplete === 'username'
      && resetMeta.method === 'post'
      && resetMeta.hasPassword === false
      && resetMeta.label;
    record(results, 'reset-attributes', resetOk, `email=${JSON.stringify(resetEmail)} form=${JSON.stringify(resetMeta)}`);

    if (screenshotDir) {
      await page.locator('#auth-reset-form').locator('..').screenshot({ path: `${screenshotDir}/auth-forgot-password.png` });
    }

    const beforeRecover = calls.length;
    await page.fill('#auth-reset-email', 'person@example.com');
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await page.waitForSelector('#auth-notice');
    const notice = (await page.locator('#auth-notice').innerText()).trim();
    const recover = calls.slice(beforeRecover).find((c) => c.url.includes('/auth/v1/recover'));
    const redirect = recover ? new URL(recover.url).searchParams.get('redirect_to') : '';
    let recoverEmail = '';
    try { recoverEmail = JSON.parse(recover?.body || '{}').email; } catch { /* leave blank */ }
    const expectedRedirect = new URL(baseURL).href;
    record(
      results,
      'reset-email-request',
      notice === 'Check your email for a password reset link.'
        && recoverEmail === 'person@example.com'
        && redirect === expectedRedirect,
      `notice=${notice} email=${recoverEmail} redirect=${redirect} expected=${expectedRedirect}`,
    );

    await page.getByRole('button', { name: 'Back to sign in' }).click();
    await page.waitForSelector('#auth-login-form');

    const beforeSignup = calls.length;
    await page.evaluate(() => window.__wtTestHooks.openAuth('signup'));
    await page.waitForSelector('#auth-signup-form');
    const signupEmail = await attrs(page.locator('#auth-signup-email'));
    const signupPassword = await attrs(page.locator('#auth-signup-password'));
    await page.fill('#auth-signup-email', 'new@example.com');
    await page.fill('#auth-signup-password', 'secret12');
    await page.locator('#auth-signup-form button[type="submit"]').click();
    await page.waitForFunction(() => document.getElementById('auth-error')?.textContent?.includes('Sign up is not available.'));
    const signupCalls = calls.slice(beforeSignup).filter((c) => c.url.includes('/signup'));
    const stillOpen = await page.locator('#auth-signup-form').count();
    record(
      results,
      'signup-rejected',
      signupCalls.length === 0 && stillOpen === 1
        && signupEmail.autoComplete === 'username'
        && signupPassword.autoComplete === 'new-password'
        && signupPassword.name === 'password',
      `signupRequests=${signupCalls.length} formStillOpen=${stillOpen} email=${JSON.stringify(signupEmail)} password=${JSON.stringify(signupPassword)}`,
    );

    await page.evaluate(() => window.__wtTestHooks.openAuth('recovery'));
    await page.waitForSelector('#auth-recovery-form');
    const recoveryUser = await attrs(page.locator('#auth-recovery-username'));
    const recoveryPassword = await attrs(page.locator('#auth-recovery-password'));
    const recoveryMethod = await page.locator('#auth-recovery-form').evaluate((form) => (form.getAttribute('method') || '').toLowerCase());
    record(
      results,
      'recovery-attributes',
      recoveryUser.name === 'username'
        && recoveryUser.autoComplete === 'username'
        && recoveryPassword.name === 'password'
        && recoveryPassword.autoComplete === 'new-password'
        && recoveryPassword.passwordRules === 'minlength: 6;'
        && recoveryMethod === 'post',
      `user=${JSON.stringify(recoveryUser)} password=${JSON.stringify(recoveryPassword)} method=${recoveryMethod}`,
    );
  } finally {
    await browser.close();
  }
  return results;
}

async function runOpen(baseURL) {
  const results = [];
  const calls = [];
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => {
    localStorage.setItem('onboarding-complete', 'true');
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.log('PAGEERROR', err.message));
  await wireAuth(page, calls);

  try {
    await openLogin(page, baseURL);
    const flag = await page.evaluate(() => window.__wtPure.isSignupAllowed());
    const toggle = await page.getByRole('button', { name: /^Sign up$/ }).count();
    record(results, 'signup-flag-on', flag === true && toggle === 1, `isSignupAllowed=${flag} toggle=${toggle}`);

    await page.getByRole('button', { name: /^Sign up$/ }).click();
    await page.waitForSelector('#auth-signup-form');
    const email = await attrs(page.locator('#auth-signup-email'));
    const password = await attrs(page.locator('#auth-signup-password'));
    const method = await page.locator('#auth-signup-form').evaluate((form) => (form.getAttribute('method') || '').toLowerCase());
    const attrsOk = email.name === 'email'
      && email.autoComplete === 'username'
      && password.name === 'password'
      && password.autoComplete === 'new-password'
      && password.passwordRules === 'minlength: 6;'
      && method === 'post';
    record(results, 'signup-attributes', attrsOk, `email=${JSON.stringify(email)} password=${JSON.stringify(password)} method=${method}`);

    const before = calls.length;
    await page.fill('#auth-signup-email', 'new@example.com');
    await page.fill('#auth-signup-password', 'secret12');
    await page.locator('#auth-signup-form button[type="submit"]').click();
    await page.waitForSelector('#auth-error');
    const err = (await page.locator('#auth-error').innerText()).trim();
    const signupCall = calls.slice(before).find((c) => c.url.includes('/signup'));
    record(
      results,
      'signup-reaches-server-when-allowed',
      !!signupCall && err === 'blocked-by-test' && !err.includes('not available'),
      `requested=${!!signupCall} error=${err}`,
    );
  } finally {
    await browser.close();
  }
  return results;
}

export async function runE2E({ closedURL, openURL, screenshotDir }) {
  const closed = await runClosed(closedURL, screenshotDir);
  const open = await runOpen(openURL);
  return [...closed, ...open];
}
