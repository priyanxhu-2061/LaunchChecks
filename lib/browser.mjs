// Opens the running app like a visitor would, on desktop and phone sizes.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { addCheck, killTree, safeEnv, UserError, writeEvidence } from './run.mjs';
import { redact } from './secrets.mjs';

export function assertAllowed(url, permission) {
  let u; try { u = new URL(url); } catch { throw new UserError(`Not a valid address: ${url}`); }
  if (!/^https?:$/.test(u.protocol)) throw new UserError('Only http and https addresses can be tested.');
  const local = /^(localhost|127\.0\.0\.1|\[::1\]|[^.]+\.localhost)$/.test(u.hostname);
  if (!local && !permission) throw new UserError(`${u.hostname} is a live site. Test it only with its owner's permission, then add --i-have-permission.`);
  return u;
}

function loadPlaywright() {
  const roots = [path.join(process.cwd(), 'x.js')];
  try { roots.push(path.join(execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), 'x.js')); } catch { /* no npm */ }
  for (const r of roots) for (const name of ['playwright', 'playwright-core', '@playwright/test']) {
    try { const m = createRequire(r)(name); if (m.chromium) return m; } catch { /* try the next one */ }
  }
  return null;
}

export async function waitFor(url, ms, child) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (child && child.exitCode !== null) return false;
    try { await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'manual' }); return true; } catch { await new Promise((r) => setTimeout(r, 500)); }
  }
  return false;
}

const slug = (s) => s.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'home';

export async function probe(run, { url, pages = ['/'], maxPages = 10, start, cwd, port, permission, waitMs = 60000 }) {
  const base = assertAllowed(url, permission);
  const area = 'App in a browser';
  let child, serverLog = '';
  try {
    if (start) {
      if (await waitFor(base, 1000)) throw new UserError(`Something is already running at ${base.origin}. Stop it or use another port, so the right app gets tested.`);
      child = spawn(start, { cwd, shell: true, detached: process.platform !== 'win32', env: safeEnv({ PORT: port || base.port || '3000' }), stdio: ['ignore', 'pipe', 'pipe'] });
      const keep = (d) => { if (serverLog.length < 1e6) serverLog += d; };
      child.stdout.on('data', keep); child.stderr.on('data', keep);
    }
    const up = await waitFor(base, waitMs, child);
    const id = 'browser:start';
    const proof = [writeEvidence(run, id, `${start ? `$ ${start}\n\n${serverLog}\n` : ''}${base.href} ${up ? 'answered' : 'did not answer'}\n`)];
    if (!up) { addCheck(run, { id, area, title: 'Starting the app', status: 'fail', severity: 'high', note: `No answer from ${base.href}.`, evidence: proof }); return; }
    addCheck(run, { id, area, title: 'Starting the app', status: 'pass', evidence: proof });

    const pw = loadPlaywright();
    let browser;
    const skip = (why) => addCheck(run, { id: 'browser:pages', area, title: 'Opening pages', status: 'unchecked', note: why });
    if (!pw) { skip('Playwright is not installed on the testing computer.'); return; }
    try { browser = await pw.chromium.launch(process.env.LAUNCHCHECKS_CHROME ? { executablePath: process.env.LAUNCHCHECKS_CHROME } : {}); }
    catch (e) { skip(`The browser could not start: ${e.message.split('\n')[0]}`); return; }
    try { await visit(run, browser, base, pages, maxPages, area); } finally { await browser.close(); }
  } finally {
    if (child) killTree(child);
  }
}

async function visit(run, browser, base, pages, maxPages, area) {
  const queue = pages.map((p) => new URL(p, base).href);
  const seen = new Set();
  const problems = { load: [], errors: [], requests: [], mobile: [], access: [] };
  const shots = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  while (queue.length && seen.size < maxPages) {
    const href = queue.shift().split('#')[0];
    if (seen.has(href)) continue;
    seen.add(href);
    const where = new URL(href).pathname + new URL(href).search;
    const page = await ctx.newPage();
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    page.on('pageerror', (e) => problems.errors.push(`${where}: ${e.message}`));
    page.on('response', (r) => { if (r.status() >= 400 && r.url().split('#')[0] !== href && new URL(r.url()).origin === base.origin && !r.url().endsWith('/favicon.ico')) problems.requests.push(`${where}: ${r.status()} ${new URL(r.url()).pathname}`); });
    page.on('requestfailed', (r) => { if (!/ERR_ABORTED/.test(r.failure()?.errorText || '') && r.url().split('#')[0] !== href) problems.requests.push(`${where}: ${r.url().split('?')[0]} (${r.failure()?.errorText})`); });
    try {
      const res = await page.goto(href, { waitUntil: 'load', timeout: 30000 });
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      if (res && res.status() >= 400) problems.load.push(`${where}: error ${res.status()}`);
      if (new URL(page.url()).origin !== base.origin) { problems.load.push(`${where}: sent the visitor to another site (${new URL(page.url()).origin}), not tested`); continue; }
      const info = await page.evaluate(() => {
        const named = (el) => el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.title;
        return {
          links: [...document.querySelectorAll('a[href]')].filter((a) => !a.hasAttribute('download')).map((a) => a.href),
          title: document.title.trim(), lang: document.documentElement.lang,
          noAlt: [...document.images].filter((i) => !i.hasAttribute('alt')).length,
          noLabel: [...document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),select,textarea')].filter((e) => !named(e) && !e.labels?.length).length,
          noName: [...document.querySelectorAll('button')].filter((b) => !named(b) && !b.textContent.trim() && !b.querySelector('img[alt]:not([alt=""]),svg title')).length,
        };
      });
      if (!info.title) problems.access.push(`${where}: the page has no title`);
      if (!info.lang) problems.access.push(`${where}: the page language is not set`);
      if (info.noAlt) problems.access.push(`${where}: images without a description: ${info.noAlt}`);
      if (info.noLabel) problems.access.push(`${where}: form fields without a label: ${info.noLabel}`);
      if (info.noName) problems.access.push(`${where}: buttons without a name: ${info.noName}`);
      // Following a link only loads a page. Links that sound like actions are left alone.
      for (const l of info.links) { const u = new URL(l); if (u.origin === base.origin && !/log-?out|sign-?out|delete|remove|unsubscribe|cancel/i.test(u.pathname + u.search) && !/\.(pdf|zip|png|jpe?g|svg|mp4|csv|xlsx?|dmg|exe)$/i.test(u.pathname)) queue.push(u.href); }
      const shot = async (size) => { const rel = `evidence/screen-${String(seen.size).padStart(2, '0')}-${slug(where).slice(0, 60)}-${size}.png`; await page.screenshot({ path: path.join(run.dir, rel) }); shots.push(rel); };
      await shot('desktop');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 1) problems.mobile.push(`${where}: ${over}px wider than a phone screen`);
      await shot('phone');
    } catch (e) { problems.load.push(`${where}: ${e.message.split('\n')[0]}`); }
    finally { await page.close(); }
  }
  const visited = [...seen].map((h) => new URL(h).pathname + new URL(h).search);
  const left = new Set(queue.map((h) => h.split('#')[0]).filter((h) => !seen.has(h))).size;
  const scope = `Pages visited (${visited.length}): ${visited.join(', ')}${left ? `\nLinked pages not visited because of the page limit: ${left}` : ''}`;
  const put = (id, title, items, severity, images = []) => addCheck(run, {
    id: `browser:${id}`, area, title: `${title} (${visited.length} ${visited.length === 1 ? 'page' : 'pages'})`, status: items.length ? 'fail' : 'pass', severity: items.length ? severity : undefined,
    note: items.length ? [...new Set(items)].slice(0, 5).join('; ') + (new Set(items).size > 5 ? '; and more' : '') : undefined,
    evidence: [writeEvidence(run, `browser:${id}`, `${scope}\n\n${[...new Set(items)].join('\n') || 'No problems seen.'}\n`), ...images],
  });
  put('pages', 'Opening pages', problems.load, 'high', shots.filter((s) => s.includes('desktop')).slice(0, 6));
  put('script-errors', 'Page script crashes', problems.errors, 'high');
  put('requests', 'Loading images, files and data', problems.requests, 'medium');
  put('mobile', 'Phone screen layout', problems.mobile, 'medium', shots.filter((s) => s.includes('phone')).slice(0, 6));
  put('accessibility', 'Basic accessibility: titles, labels and image descriptions', problems.access, 'low');
}

// One backend request, with the answer kept as proof.
export async function request(run, { id, title, url, method = 'GET', headers = [], body, bodyFile, expectStatus, expectText, rejectText, area = 'Backend', severity = 'high', permission }) {
  if (!expectStatus && !expectText && !rejectText) throw new UserError('Say what the right answer is: --expect-status, --expect-text or --reject-text.');
  assertAllowed(url, permission);
  const h = Object.fromEntries(headers.map((x) => { const i = x.indexOf(':'); if (i < 1) throw new UserError(`Header must look like "Name: value": ${x}`); return [x.slice(0, i).trim(), x.slice(i + 1).trim()]; }));
  if (bodyFile) body = fs.readFileSync(bodyFile, 'utf8');
  let res, text;
  try { res = await fetch(url, { method, headers: h, body, redirect: 'manual', signal: AbortSignal.timeout(30000) }); text = await res.text(); }
  catch (e) {
    return addCheck(run, { id, title, area, status: 'fail', severity, note: `No answer: ${e.cause?.code || e.message}`, evidence: [writeEvidence(run, id, `${method} ${url}\n\n${e.cause?.code || e.message}\n`)] });
  }
  const wrong = [];
  if (expectStatus && !String(expectStatus).split(',').map(Number).includes(res.status)) wrong.push(`expected status ${expectStatus}, got ${res.status}`);
  if (expectText && !text.includes(expectText)) wrong.push(`the answer did not contain "${expectText}"`);
  if (rejectText && text.includes(rejectText)) wrong.push(`the answer contained "${rejectText}"`);
  const log = `${method} ${url}\n${Object.keys(h).map((k) => `${k}: ${/auth|cookie|key|token/i.test(k) ? '[hidden]' : h[k]}`).join('\n')}\n${body ? `\n${body}\n` : ''}\n--- answer ---\nstatus ${res.status}\n${redact(text.slice(0, 20000))}\n`;
  return addCheck(run, { id, title, area, status: wrong.length ? 'fail' : 'pass', severity: wrong.length ? severity : undefined, note: wrong.join('; ') || undefined, evidence: [writeEvidence(run, id, log)] });
}
