import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { detect } from '../lib/detect.mjs';
import { addCheck, judge, loadRun, parseTarget, recordManual, runCommand, runSteps, save, startRun, writeEvidence } from '../lib/run.mjs';
import { scan, scanFiles } from '../lib/scan.mjs';
import { redact } from '../lib/secrets.mjs';
import { assertAllowed, probe, request } from '../lib/browser.mjs';
import { compare, guaranteeText, html, markdown, verdict, writeReport } from '../lib/report.mjs';

const CLI = path.resolve(import.meta.dirname, '../bin/launchchecks.mjs');
const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lc-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const tree = (t, files) => { const d = path.join(tmp(t), 'app'); fs.mkdirSync(d); for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), typeof c === 'string' ? c : JSON.stringify(c)); } return d; };
const begin = (t, files) => { const run = startRun(tree(t, files), { out: tmp(t) }); run.detected = detect(run.source); save(run); return run; };
const serve = async (t, handler) => { const s = http.createServer(handler); await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); s.close(); }); return `http://127.0.0.1:${s.address().port}`; };
const get = (run, id) => run.checks.find((c) => c.id === id);
const pass = (run, id) => addCheck(run, { id, title: id, status: 'pass', evidence: [writeEvidence(run, id, 'proof')] });
const fail = (run, id) => addCheck(run, { id, title: id, status: 'fail', evidence: [writeEvidence(run, id, 'proof')] });

test('accepts GitHub links and rejects anything that could be an option or another host', () => {
  assert.equal(parseTarget('https://github.com/a/b.git').url, 'https://github.com/a/b');
  assert.equal(parseTarget('github.com/a/b.js').repo, 'b.js');
  assert.equal(parseTarget('https://github.com/a/b/tree/feat/x').branch, 'feat/x');
  for (const bad of ['https://evil.com/a/b', '--upload-pack=x', 'https://github.com/a/..', 'https://github.com/a/b/tree/--x', 'https://github.com/a/b;rm']) assert.throws(() => parseTarget(bad), bad);
});

test('finds frontends and backends in a repo with many languages', (t) => {
  const d = detect(tree(t, {
    'web/package.json': { dependencies: { react: '1', vite: '1' }, scripts: { build: 'vite build', test: 'vitest', dev: 'vite' } }, 'web/package-lock.json': '{}', 'web/src/a.tsx': '',
    'api/requirements.txt': 'Django==5\n', 'api/manage.py': '', 'api/shop/tests.py': '',
    'svc/go.mod': 'module x\nrequire github.com/gin-gonic/gin v1\n', 'svc/main.go': '',
    'core/Cargo.toml': '[dependencies]\naxum = "1"\n', 'core/src/lib.rs': '',
    'java/pom.xml': '<x>spring-boot</x>', 'java/sub/pom.xml': '<x/>', 'net/App.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"/>',
    'php/composer.json': { require: { 'laravel/framework': '1' } }, 'php/artisan': '', 'rb/Gemfile': "gem 'rails'", 'rb/spec/a_spec.rb': '',
    'app/pubspec.yaml': 'dependencies:\n  flutter:\n    sdk: flutter\n', 'site/index.html': '<p>', 'x/a.nim': '', 'node_modules/z/package.json': '{}',
  }));
  const by = Object.fromEntries(d.projects.map((p) => [p.dir, p]));
  assert.deepEqual([by.web.role, by.web.frameworks], ['frontend', ['React', 'Vite']]);
  assert.deepEqual(by.web.steps.map((s) => s.cmd), ['npm ci', 'npm run build', 'npm run test', 'npm audit --omit=dev --json']);
  for (const [dir, fw] of [['api', 'Django'], ['svc', 'Gin'], ['core', 'Axum'], ['java', 'Spring Boot'], ['net', 'ASP.NET Core'], ['php', 'Laravel'], ['rb', 'Rails']]) assert.deepEqual([dir, by[dir].role, by[dir].frameworks], [dir, 'backend', [fw]]);
  assert.equal(by.app.ecosystem, 'Flutter');
  assert.equal(by.site.role, 'frontend');
  assert.equal(by['java/sub'], undefined);
  assert.ok(d.languages.some((l) => l.name === 'Nim'));
  assert.equal(new Set(d.projects.flatMap((p) => p.steps.map((s) => s.id))).size, d.projects.flatMap((p) => p.steps).length);
});

test('workspace packages use the root install and package manager', (t) => {
  const d = detect(tree(t, { 'package.json': { workspaces: ['p/*'] }, 'pnpm-lock.yaml': '', 'p/a/package.json': { scripts: { test: 'x' }, dependencies: { express: '1' } } }));
  const a = d.projects.find((p) => p.dir === 'p/a');
  assert.deepEqual([a.role, a.needsInstallFrom, a.steps.map((s) => s.cmd)], ['backend', '', ['pnpm run test']]);
});

test('nothing can pass or fail without evidence, and a failure cannot be relabelled as a pass', (t) => {
  const run = begin(t, { 'a.txt': 'x' });
  assert.throws(() => recordManual(run, { id: 'a', title: 'A', status: 'pass' }), /without evidence/);
  assert.throws(() => recordManual(run, { id: 'a', title: 'A', status: 'unchecked' }), /why/);
  const empty = path.join(run.dir, 'empty.log'), proof = path.join(run.dir, 'proof.log');
  fs.writeFileSync(empty, ''); fs.writeFileSync(proof, 'it broke');
  assert.throws(() => recordManual(run, { id: 'a', title: 'A', status: 'pass', evidence: [empty] }), /without evidence/);
  recordManual(run, { id: 'a', title: 'A', status: 'fail', evidence: [proof] });
  assert.throws(() => recordManual(run, { id: 'a', title: 'A', status: 'pass', evidence: [proof] }), /already failed/);
  assert.equal(loadRun(run.dir).checks.length, 1);
});

test('finds secrets and private settings without ever writing the values', (t) => {
  const key = `sk_live_${'a1B2'.repeat(6)}`;
  const run = begin(t, { 'pay.js': `x\nconst k='${key}'`, '.env': 'A=1', '.env.example': 'A=', 'c.ts': `NEXT_PUBLIC_${'STRIPE_SECRET'}` });
  assert.deepEqual(scanFiles(run.source).secrets, [{ file: 'pay.js', line: 2, kind: 'Stripe live key' }]);
  scan(run, run.detected);
  for (const id of ['source:secrets', 'source:env-files', 'source:public-secrets']) assert.equal(get(run, id).status, 'fail', id);
  assert.match(get(run, 'source:env-files').note, /: \.env$/);
  writeEvidence(run, 'x', key); writeReport(run);
  for (const f of fs.readdirSync(run.dir, { recursive: true })) { const p = path.join(run.dir, f); if (fs.statSync(p).isFile()) assert.ok(!fs.readFileSync(p, 'utf8').includes(key), f); }
});

test('key IDs in public Amazon product links are not secrets, but the same key elsewhere is', (t) => {
  const key = `AKIA${'ABCD1234'.repeat(2)}`;
  const run = begin(t, { 'page.html': `<a href="https://amazon.com/dp/B1?psc=1&amp;SubscriptionId=${key}&amp;tag=x">`, 'aws.py': `KEY = "${key}"\nurl = "https://x.test/?SubscriptionId=" + "${key}"\n` });
  assert.deepEqual(scanFiles(run.source).secrets.map((s) => [s.file, s.line]), [['aws.py', 1], ['aws.py', 2]]);
  assert.ok(!redact(`SubscriptionId=${key}`).includes(key), 'reports still hide it');
});

test('newer Python syntax is not blamed on the app, but real mistakes are', (t) => {
  const broken = 'def f(:\n';
  const check = (files) => { const run = begin(t, files); scan(run, run.detected); const c = get(run, 'syntax:python'); return { ...c, proof: fs.readFileSync(path.join(run.dir, c.evidence[0]), 'utf8') }; };
  for (const [name, text] of [
    ['pyproject.toml', '[project]\nrequires-python = ">=3.99,<4"\n'], ['pyproject.toml', '[tool.poetry.dependencies]\npython = "^3.99"\n'],
    ['setup.py', 'setup(python_requires=">=3.99")\n'], ['setup.cfg', '[options]\npython_requires = >=3.99\n'], ['.python-version', '3.99.1\n'], ['runtime.txt', 'python-3.99.1\n'], ['Pipfile', '[requires]\npython_version = "3.99"\n'],
  ]) {
    const c = check({ [name]: text, 'src/a.py': broken });
    assert.deepEqual([c.status, c.severity], ['unchecked', undefined], name);
    assert.match(c.note, /needs Python 3\.99.*this computer has 3\.\d+/, name);
    assert.match(c.proof, /src\/a\.py/, name);
  }
  for (const files of [{}, { 'pyproject.toml': '[project]\nrequires-python = ">=3.8,<3.99"\n' }, { '.python-version': 'pypy\n' }]) assert.equal(check({ ...files, 'a.py': broken }).status, 'fail', JSON.stringify(files));
  // Each file follows the version of its own folder, so one new project does not hide a mistake in another.
  const mixed = check({ 'new/.python-version': '3.99', 'new/a.py': broken, 'old/b.py': broken });
  assert.equal(mixed.status, 'fail');
  assert.match(mixed.proof, /old\/b\.py/);
  assert.equal(check({ '.python-version': '3.99', 'a.py': 'x = 1\n' }).status, 'pass');
});

test('syntax checks report broken files without running them', (t) => {
  const marker = path.join(tmp(t), 'ran');
  const run = begin(t, { 'ok.py': `open(${JSON.stringify(marker)}, "w")\n`, 'bad.sh': 'if then', 'ok.mjs': 'export default 1' });
  scan(run, run.detected);
  assert.deepEqual(['python', 'shell', 'javascript-module'].map((l) => get(run, `syntax:${l}`).status), ['pass', 'fail', 'pass']);
  assert.ok(!fs.existsSync(marker));
});

test('runs a real project, and skips later steps when the install fails', async (t) => {
  const good = begin(t, { 'package.json': { name: 'x', scripts: { build: 'node -e 0', test: 'node -e "process.exit(3)"' } } });
  await runSteps(good, good.detected);
  const st = (r) => Object.fromEntries(r.checks.map((c) => [c.id.split(':')[1], c.status]));
  assert.deepEqual(st(good), { install: 'pass', build: 'pass', test: 'fail' });
  assert.match(get(good, 'root-javascript-typescript:test').note, /exit code 3/);
  const bad = begin(t, { 'package.json': { name: 'x', scripts: { preinstall: 'node -e "process.exit(1)"', test: 'node -e 0' } } });
  await runSteps(bad, bad.detected);
  assert.deepEqual(st(bad), { install: 'fail', test: 'unchecked' });
});

test('setup problems are not blamed on the app', async (t) => {
  assert.equal(judge({ kind: 'test', cmd: 'x' }, { code: 127, output: '' }).status, 'unchecked');
  assert.equal(judge({ kind: 'test', cmd: 'py -m pytest' }, { code: 5, output: '' }).status, 'unchecked');
  assert.equal(judge({ kind: 'test', cmd: 'go test ./...' }, { code: 0, output: '?   \tx\t[no test files]\n' }).status, 'unchecked');
  assert.equal(judge({ kind: 'test', cmd: 'go test ./...' }, { code: 0, output: '?   \tx\t[no test files]\nok  \ty\t0.1s\n' }).status, 'pass');
  assert.equal(judge({ kind: 'audit', cmd: 'npm audit --json' }, { code: 1, stdout: '{"error":{}}' }).status, 'unchecked');
  assert.equal(judge({ kind: 'audit', cmd: 'npm audit --json' }, { code: 1, stdout: '{"metadata":{"vulnerabilities":{"high":1,"critical":0}}}' }).status, 'fail');
  const slow = await runCommand('node -e "setTimeout(()=>{},60000)"', { cwd: tmp(t), timeoutMs: 500 });
  assert.equal(judge({ kind: 'test', cmd: 'x' }, slow).status, 'unchecked');
});

test("the tested app cannot see the tester's keys", async (t) => {
  process.env.ANTHROPIC_API_KEY = 'private-value';
  t.after(() => delete process.env.ANTHROPIC_API_KEY);
  const r = await runCommand('node -p "String(process.env.ANTHROPIC_API_KEY)"', { cwd: tmp(t), timeoutMs: 20000 });
  assert.equal(r.output.trim(), 'undefined');
});

test('live sites need permission', () => {
  assert.throws(() => assertAllowed('https://shop.example.com'), /permission/);
  assert.throws(() => assertAllowed('http://localhost.evil.com'), /permission/);
  assert.throws(() => assertAllowed('file:///etc/passwd', true), /http/);
  assertAllowed('http://localhost:3000'); assertAllowed('https://shop.example.com', true);
});

test('backend requests pass or fail on the real answer', async (t) => {
  const url = await serve(t, (q, r) => { r.statusCode = q.url === '/orders/2' && !q.headers.authorization ? 401 : 200; r.end('{"total":10}'); });
  const run = begin(t, { 'a.txt': 'x' });
  assert.equal((await request(run, { id: 'a', title: 'A', url: `${url}/orders/2`, expectStatus: '401,403' })).status, 'pass');
  assert.equal((await request(run, { id: 'b', title: 'B', url, headers: ['Authorization: Bearer abc123'], expectText: '"total":9' })).status, 'fail');
  assert.ok(!fs.readFileSync(path.join(run.dir, 'evidence/b.log'), 'utf8').includes('abc123'));
  await assert.rejects(request(run, { id: 'c', title: 'C', url }), /right answer/);
});

test('the browser finds broken pages, script crashes and phone layout problems', async (t) => {
  const page = (b) => `<!doctype html><html lang="en"><title>x</title><meta name="viewport" content="width=device-width">${b}</html>`;
  const url = await serve(t, (q, r) => { r.setHeader('content-type', 'text/html'); if (q.url === '/') r.end(page('<a href="/wide">w</a><a href="/gone">g</a><a href="/logout">out</a>')); else if (q.url === '/wide') r.end(page('<div style="width:900px">w</div><input><script>nope()</script>')); else { r.statusCode = 404; r.end(page('no')); } });
  const run = begin(t, { 'a.txt': 'x' });
  await probe(run, { url });
  if (get(run, 'browser:pages').status === 'unchecked') return t.skip(get(run, 'browser:pages').note);
  assert.match(get(run, 'browser:pages').note, /^\/gone: error 404$/);
  assert.match(get(run, 'browser:script-errors').note, /nope/);
  assert.match(get(run, 'browser:mobile').note, /\/wide/);
  assert.match(get(run, 'browser:accessibility').note, /form fields without a label: 1/);
  assert.match(html(run), /data:image\/png;base64/);
});

test('the verdict and guarantee never claim more than was checked', (t) => {
  const run = begin(t, { 'a.txt': 'x' });
  assert.equal(verdict(run).state, 'none');
  pass(run, 'a');
  assert.equal(verdict(run).state, 'pass');
  assert.ok(writeReport(run).some((f) => f.endsWith('badge.svg')));
  addCheck(run, { id: 'b', title: 'B', status: 'unchecked', note: 'why' });
  assert.equal(verdict(run).state, 'partial');
  assert.ok(!writeReport(run).some((f) => f.endsWith('badge.svg')) && !fs.existsSync(path.join(run.dir, 'badge.svg')));
  fail(run, 'c');
  assert.equal(verdict(run).state, 'fail');
  assert.equal(guaranteeText(run, { guarantee: true }).promise, '');
  const text = markdown(run, { config: { business: 'Shop QA', guarantee: true } });
  assert.match(text, /Shop QA will retest/);
  assert.match(text, /does not guarantee that the app is fully secure or free of bugs/);
});

test('a retest separates fixed, failing, new and untested problems', (t) => {
  const a = begin(t, { x: '' }), b = begin(t, { x: '' });
  for (const id of ['fixed', 'still', 'gone']) fail(a, id);
  pass(a, 'broke');
  pass(b, 'fixed'); fail(b, 'still'); fail(b, 'broke');
  const ids = Object.fromEntries(Object.entries(compare(a, b)).map(([k, v]) => [k, v.map((c) => c.id)]));
  assert.deepEqual(ids, { fixed: ['fixed'], still: ['still'], notRetested: ['gone'], newProblems: ['broke'] });
});

test('text from the tested app cannot inject HTML into the report', (t) => {
  const run = begin(t, { x: '' });
  addCheck(run, { id: 'a', title: '<script>alert(1)</script>', status: 'fail', note: '<img src=x onerror=1>', evidence: [writeEvidence(run, 'a', '</pre><script>1</script>')] });
  assert.ok(!/<script>|<img src=x/.test(html(run)));
});

test('the command line works end to end and refuses to run code without agreement', (t) => {
  const app = tree(t, { 'package.json': { name: 'x', scripts: { test: 'node -e 0' } } }), out = tmp(t);
  const started = execFileSync('node', [CLI, 'start', app, '--out', out], { encoding: 'utf8' });
  const dir = /"run": "(.*?)"/.exec(started)[1];
  const refused = spawnSync('node', [CLI, 'run', '--run', dir], { encoding: 'utf8' });
  assert.equal(refused.status, 1); assert.match(refused.stderr, /--allow-code/);
  execFileSync('node', [CLI, 'run', '--run', dir, '--allow-code']);
  assert.match(execFileSync('node', [CLI, 'report', '--run', dir], { encoding: 'utf8', cwd: out }), /checks passed/);
  assert.ok(fs.existsSync(path.join(dir, 'report.html')));
});
