#!/usr/bin/env node
/**
 * Headless GA4 consent checks against a local production build.
 *
 * GA only runs when NODE_ENV is production and the host is humanmadelogic.com
 * or www.humanmadelogic.com, so Chromium maps those hosts to the local server.
 *
 * Usage:
 *   NEXT_PUBLIC_GA_MEASUREMENT_ID=G-TESTLOCAL1 npm run build
 *   node scripts/test-ga4-consent.mjs
 *
 * Optional env:
 *   GA_CONSENT_BASE_URL  default http://humanmadelogic.com:3456
 *   GA_CONSENT_PORT      default 3456
 *   GA_CONSENT_SKIP_SERVER=1  if a production server is already running
 */
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const PORT = Number(process.env.GA_CONSENT_PORT || 3456);
const BASE_URL = process.env.GA_CONSENT_BASE_URL || `http://humanmadelogic.com:${PORT}`;
const WAIT_MS = 6000;
const COLLECT_TIMEOUT_MS = 15000;

const GA_HOST_RE =
  /(^|\.)((google-analytics|analytics\.google|googletagmanager|doubleclick)\.com)$/i;

function isGaUrl(url) {
  try {
    const host = new URL(url).hostname;
    return GA_HOST_RE.test(host) || host === 'region1.google-analytics.com';
  } catch {
    return false;
  }
}

function gaCookies(cookies) {
  return cookies.filter((cookie) => cookie.name === '_ga' || cookie.name.startsWith('_ga_'));
}

function collectCount(requests) {
  return requests.filter(
    (entry) => isGaUrl(entry.url) && (entry.url.includes('/g/collect') || entry.url.includes('/collect')),
  ).length;
}

async function waitForCollect(requests, previousCount, timeoutMs = COLLECT_TIMEOUT_MS) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (collectCount(requests) > previousCount) return;
    await delay(250);
  }
  throw new Error(`Timed out waiting for a GA collect request (had ${previousCount})`);
}

async function waitForGaCookies(context, timeoutMs = COLLECT_TIMEOUT_MS) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (gaCookies(await context.cookies()).length > 0) return;
    await delay(250);
  }
  throw new Error('Timed out waiting for _ga cookies');
}

function summarise(label, requests, cookies) {
  const gaRequests = requests.filter((entry) => isGaUrl(entry.url));
  const cookiesFound = gaCookies(cookies);
  return {
    label,
    gaRequestCount: gaRequests.length,
    gaRequests: gaRequests.map((entry) => `${entry.method} ${entry.url}`),
    gaCookies: cookiesFound.map((cookie) => `${cookie.name}=${cookie.value}; domain=${cookie.domain}; path=${cookie.path}`),
  };
}

async function waitForServer(url, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url, { redirect: 'manual' });
      if (response.ok || response.status === 304 || response.status === 308 || response.status === 307) {
        return;
      }
    } catch {
      // server not up yet
    }
    await delay(400);
  }
  throw new Error(`Server did not become ready at ${url}`);
}

async function startServer() {
  if (process.env.GA_CONSENT_SKIP_SERVER === '1') return null;
  const child = spawn('npx', ['next', 'start', '-p', String(PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'production' },
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  await waitForServer(`http://127.0.0.1:${PORT}/`);
  return child;
}

async function withPage(browser, run) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const requests = [];
  page.on('request', (request) => {
    requests.push({ method: request.method(), url: request.url() });
  });
  try {
    const result = await run({ context, page, requests });
    return result;
  } finally {
    await context.close();
  }
}

async function openHome(page) {
  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
  await delay(WAIT_MS);
}

async function snapshot(label, context, requests) {
  return summarise(label, requests, await context.cookies());
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const server = await startServer();
  const browser = await chromium.launch({
    args: [
      '--host-resolver-rules=MAP humanmadelogic.com 127.0.0.1, MAP www.humanmadelogic.com 127.0.0.1',
    ],
  });

  const results = [];

  try {
    results.push(
      await withPage(browser, async ({ context, page, requests }) => {
        await openHome(page);
        await page.goto(`${BASE_URL}/contact`, { waitUntil: 'networkidle' });
        await delay(WAIT_MS);
        const banner = page.getByRole('region', { name: 'Cookies and privacy' });
        await banner.waitFor({ state: 'visible' });
        return snapshot('a_fresh_no_consent', context, requests);
      }),
    );

    results.push(
      await withPage(browser, async ({ context, page, requests }) => {
        await openHome(page);
        await page.getByRole('button', { name: 'Reject non-essential' }).click();
        await delay(WAIT_MS);
        await page.goto(`${BASE_URL}/about`, { waitUntil: 'networkidle' });
        await delay(WAIT_MS);
        return snapshot('b_after_reject', context, requests);
      }),
    );

    results.push(
      await withPage(browser, async ({ context, page, requests }) => {
        await openHome(page);
        const before = requests.filter((entry) => isGaUrl(entry.url)).length;
        await page.getByRole('button', { name: 'Accept all' }).click();
        await waitForCollect(requests, 0);
        await waitForGaCookies(context);
        const afterAccept = await snapshot('c_after_accept', context, requests);
        afterAccept.gaRequestsBeforeAccept = before;
        afterAccept.collectRequests = afterAccept.gaRequests.filter((url) => url.includes('/g/collect') || url.includes('/collect'));

        const beforeNav = requests.filter((entry) => isGaUrl(entry.url)).length;
        const collectsBeforeNav = collectCount(requests);
        await page.getByRole('link', { name: 'View services' }).click();
        await page.waitForURL('**/services');
        await waitForCollect(requests, collectsBeforeNav);
        const afterNav = await snapshot('d_client_navigation_after_accept', context, requests);
        afterNav.gaRequestsBeforeNavigation = beforeNav;
        afterNav.collectRequestsBeforeNavigation = collectsBeforeNav;
        afterNav.collectRequests = afterNav.gaRequests.filter((url) => url.includes('/g/collect') || url.includes('/collect'));
        afterNav.landedOn = page.url();

        const collectsBeforeReload = collectCount(requests);
        await page.reload({ waitUntil: 'networkidle' });
        await waitForCollect(requests, collectsBeforeReload);
        const afterReload = await snapshot('e_reload_after_accept', context, requests);
        afterReload.collectRequests = afterReload.gaRequests.filter((url) => url.includes('/g/collect') || url.includes('/collect'));

        return { afterAccept, afterNav, afterReload };
      }),
    );

    const acceptBundle = results.pop();
    results.push(acceptBundle.afterAccept, acceptBundle.afterNav, acceptBundle.afterReload);

    results.push(
      await withPage(browser, async ({ context, page, requests }) => {
        await openHome(page);
        await page.getByRole('button', { name: 'Accept all' }).click();
        await waitForCollect(requests, 0);
        await waitForGaCookies(context);
        const cookiesAfterAccept = gaCookies(await context.cookies());
        await page.getByRole('button', { name: 'Cookie settings' }).click();
        await page.getByRole('button', { name: 'Reject non-essential' }).click();
        await delay(1500);
        const cookiesAfterWithdraw = gaCookies(await context.cookies());
        const requestsAfterWithdraw = requests.filter((entry) => isGaUrl(entry.url)).length;
        await page.getByRole('link', { name: 'View services' }).click();
        await page.waitForURL('**/services');
        await delay(WAIT_MS);
        const afterNav = await snapshot('f_withdraw_then_navigate', context, requests);
        afterNav.gaCookiesAfterAccept = cookiesAfterAccept.map((cookie) => cookie.name);
        afterNav.gaCookiesAfterWithdraw = cookiesAfterWithdraw.map((cookie) => cookie.name);
        afterNav.gaRequestsAfterWithdraw = requestsAfterWithdraw;
        afterNav.newGaRequestsAfterWithdraw =
          afterNav.gaRequestCount - requestsAfterWithdraw;
        return afterNav;
      }),
    );

    const fresh = results.find((row) => row.label === 'a_fresh_no_consent');
    const reject = results.find((row) => row.label === 'b_after_reject');
    const accept = results.find((row) => row.label === 'c_after_accept');
    const nav = results.find((row) => row.label === 'd_client_navigation_after_accept');
    const reload = results.find((row) => row.label === 'e_reload_after_accept');
    const withdraw = results.find((row) => row.label === 'f_withdraw_then_navigate');

    assert(fresh.gaRequestCount === 0, `Fresh visit sent GA requests: ${fresh.gaRequests.join(', ')}`);
    assert(fresh.gaCookies.length === 0, `Fresh visit set GA cookies: ${fresh.gaCookies.join(', ')}`);
    assert(reject.gaRequestCount === 0, `Reject sent GA requests: ${reject.gaRequests.join(', ')}`);
    assert(reject.gaCookies.length === 0, `Reject set GA cookies: ${reject.gaCookies.join(', ')}`);
    assert(accept.gaRequestsBeforeAccept === 0, 'GA requested before Accept');
    assert(accept.gaRequestCount > 0, 'Accept did not load GA');
    assert(
      accept.gaRequests.some((url) => url.includes('googletagmanager.com/gtag/js')),
      'Accept did not load gtag.js',
    );
    assert(accept.collectRequests.length > 0, 'Accept did not send a collect/page_view request');
    assert(accept.gaCookies.length > 0, 'Accept did not set _ga cookies');
    assert(
      nav.collectRequests.length > accept.collectRequests.length,
      'Client-side navigation after Accept sent no new GA collect request',
    );
    assert(
      reload.collectRequests.length > nav.collectRequests.length,
      'Reload after Accept sent no new GA collect request',
    );
    assert(withdraw.gaCookiesAfterAccept.length > 0, 'Withdraw case never received _ga cookies after Accept');
    assert(withdraw.gaCookiesAfterWithdraw.length === 0, `Withdraw left GA cookies: ${withdraw.gaCookiesAfterWithdraw.join(', ')}`);
    assert(withdraw.gaCookies.length === 0, `Navigate after withdraw still had GA cookies: ${withdraw.gaCookies.join(', ')}`);
    assert(
      withdraw.newGaRequestsAfterWithdraw === 0,
      `Navigate after withdraw sent new GA requests: ${withdraw.gaRequests.join(', ')}`,
    );

    console.log(JSON.stringify({ ok: true, baseUrl: BASE_URL, results }, null, 2));
  } finally {
    await browser.close();
    if (server) {
      server.kill('SIGTERM');
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
