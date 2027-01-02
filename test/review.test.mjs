import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { GROUPS, TOPICS } from '../lib/topics.mjs';
import { addReview } from '../lib/review.mjs';
import { addCheck, loadRun, startRun, UserError, writeEvidence } from '../lib/run.mjs';
import { compareReview, html, markdown, verdict, writeReport } from '../lib/report.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'bin/launchchecks.mjs');
const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lc-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const FILES = { 'api/main.py': 'def a():\n    return 1\n\nKEY = "hunter2hunter2"\nq = f("SELECT id FROM orders WHERE id = ?")\n' };
const begin = (t, files = FILES) => {
  const base = tmp(t), app = path.join(base, 'app');
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true }); fs.writeFileSync(path.join(app, f), c); }
  return startRun(app, { out: path.join(base, 'out') });
};
const problem = (extra = {}) => ({ id: 'timeouts', status: 'problem', severity: 'medium', file: 'api/main.py', line: 2, reason: 'No time limit', fix: 'Add one', ...extra });
const get = (run, id) => run.review.find((r) => r.id === id);

test('every review topic belongs to a group and says what to look for', () => {
  assert.equal(TOPICS.length, 34);
  assert.equal(new Set(TOPICS.map((x) => x.id)).size, 34);
  assert.deepEqual(Object.keys(GROUPS).map((g) => [g, TOPICS.filter((x) => x.group === g).length]), [['data', 10], ['access', 13], ['failure', 6], ['upkeep', 5]]);
  for (const x of TOPICS) assert.ok(/^[a-z0-9-]+$/.test(x.id) && x.title && x.look.length > 30, x.id);
});

test('review answers are stored, and topics without an answer are never silent', (t) => {
  const run = begin(t);
  addReview(run, [problem(), { id: 'cors', status: 'not-needed', reason: 'No browser uses it' }]);
  assert.equal(run.review.length, 34);
  assert.deepEqual([get(run, 'timeouts').status, get(run, 'timeouts').quote, get(run, 'timeouts').severity], ['problem', 'return 1', 'medium']);
  assert.deepEqual([get(run, 'csrf').status, get(run, 'csrf').reason], ['cannot-tell', 'Not reviewed.']);
  addReview(run, [{ id: 'cors', status: 'handled', reason: 'One origin', file: 'api/main.py', line: 1 }]);
  assert.deepEqual([get(run, 'cors').status, get(run, 'timeouts').status], ['handled', 'problem']);
  assert.deepEqual(loadRun(run.dir).review, run.review);
  assert.deepEqual(run.checks, []);
});

test('invented or incomplete review answers are refused, and nothing is stored', (t) => {
  const run = begin(t);
  fs.writeFileSync(path.join(run.source, '../outside.txt'), 'x\n');
  fs.symlinkSync(path.join(run.source, '../outside.txt'), path.join(run.source, 'link.txt'));
  for (const bad of [
    { id: 'nonsense' }, { status: 'fine' }, { severity: undefined }, { severity: 'huge' }, { fix: '' }, { reason: '' }, { reason: 5 },
    { file: 'api/none.py' }, { line: 99 }, { line: 0 }, { line: 'x' }, { line: undefined }, { line: '4-2' }, { file: 'api' },
    { file: '../outside.txt', line: 1 }, { file: '/etc/hostname', line: 1 }, { file: 'link.txt', line: 1 }, { file: undefined, line: undefined },
  ]) assert.throws(() => addReview(run, [problem({ id: 'cors' }), problem(bad)]), (e) => e.message.includes(bad.id || 'timeouts'), JSON.stringify(bad));
  assert.throws(() => addReview(run, [{ id: 'cors', status: 'handled', reason: 'ok' }]), /cors/);
  assert.throws(() => addReview(run, [problem(), problem()]), /timeouts/);
  for (const bad of [null, {}, 'x', [null], ['x']]) assert.throws(() => addReview(run, bad), UserError);
  assert.equal(run.review, undefined);
});

test('full paths, line ranges and things missing everywhere are accepted', (t) => {
  const run = begin(t);
  addReview(run, [
    problem({ file: path.join(run.source, 'api/main.py'), line: '1-2' }),
    problem({ id: 'rate-limiting', file: undefined, line: undefined, searched: 'limiter, throttle' }),
  ]);
  assert.deepEqual([get(run, 'timeouts').file, get(run, 'timeouts').line], ['api/main.py', '1-2']);
  assert.equal(get(run, 'rate-limiting').searched, 'limiter, throttle');
});

test('quoted lines never show something that looks like a secret', (t) => {
  const run = begin(t);
  addReview(run, [problem({ line: 4, quote: 'made up' }), problem({ id: 'query-limits', line: 5 }), problem({ id: 'secrets-in-code', severity: 'high', line: 4 })]);
  assert.equal(get(run, 'timeouts').quote, 'KEY = "[hidden]"');
  assert.match(get(run, 'query-limits').quote, /SELECT id FROM orders/);
  assert.equal(get(run, 'secrets-in-code').quote, undefined);
  assert.ok(!fs.readFileSync(path.join(run.dir, 'results.json'), 'utf8').includes('hunter2'));
});

test('the command line lists topics and stores answers from several files', (t) => {
  const run = begin(t);
  const lc = (...a) => spawnSync('node', [CLI, ...a], { encoding: 'utf8' });
  const data = lc('topics', '--group', 'data');
  assert.ok(data.stdout.includes('n-plus-one') && !data.stdout.includes('csrf'));
  assert.ok(lc('topics').stdout.includes('csrf'));
  assert.equal(lc('topics', '--group', 'x').status, 1);
  const file = (n, x) => { const f = path.join(run.dir, n); fs.writeFileSync(f, x); return f; };
  const one = file('1.json', JSON.stringify([problem()])), two = file('2.json', JSON.stringify([{ id: 'cors', status: 'not-needed', reason: 'x' }]));
  const ok = lc('review', '--run', run.dir, '--file', one, '--file', two);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /1 problem/);
  assert.equal(loadRun(run.dir).review.filter((r) => r.reason !== 'Not reviewed.').length, 2);
  const bad = lc('review', '--run', run.dir, '--file', file('3.json', '{nope'));
  assert.ok(bad.status === 1 && /not valid JSON/.test(bad.stderr));
  assert.match(lc('show', '--run', run.dir).stdout, /problem\s+timeouts/);
});

const pass = (run, id) => addCheck(run, { id, title: id, area: 'Backend', status: 'pass', evidence: [writeEvidence(run, id, 'proof')] });
const text = (run, opts) => [html(run, opts), markdown(run, opts)];

test('the report shows the review apart from the checks, with the worst problems first', (t) => {
  const run = begin(t);
  pass(run, 'a');
  const before = text(run);
  for (const r of before) assert.ok(!/code review/i.test(r));
  addReview(run, [
    problem({ id: 'structured-logging', severity: 'low' }), problem({ id: 'role-checks', severity: 'high' }), problem(),
    { id: 'cors', status: 'handled', reason: 'One origin', file: 'api/main.py', line: 1 }, { id: 'csrf', status: 'not-needed', reason: 'No cookies' },
  ]);
  for (const r of text(run)) {
    const part = r.slice(r.indexOf('Code review'));
    assert.ok(part.includes('These answers come from reading the code, not from running it.'));
    const at = ['Role checks on the server', 'Time limits on calls', 'Useful logs', 'CORS rules', 'CSRF protection'].map((x) => part.indexOf(x));
    assert.ok(at.every((x) => x > 0) && at.every((x, i) => !i || x > at[i - 1]), String(at));
    assert.ok(part.includes('api/main.py:2') && part.includes('return 1') && part.includes('Add one'));
  }
  for (const r of text(run, { config: { business: 'B', guarantee: true } })) assert.ok(/refund.*does not cover the code review/.test(r));
  for (const r of text(run)) assert.ok(!/does not cover the code review/.test(r));
});

test('only a serious review problem changes the verdict, and a review never counts as a passed check', (t) => {
  const run = begin(t);
  pass(run, 'a');
  const badge = () => writeReport(run).some((f) => f.endsWith('badge.svg'));
  const clean = verdict(run);
  addReview(run, [problem({ severity: 'low' }), { id: 'cors', status: 'handled', reason: 'x', file: 'api/main.py', line: 1 }]);
  assert.deepEqual(verdict(run), clean);
  assert.equal(badge(), true);
  addReview(run, [problem({ severity: 'high' })]);
  assert.deepEqual([verdict(run).state, verdict(run).pass], ['fail', 1]);
  assert.equal(verdict(run).text, 'Not ready yet: 1 serious problem in the code review');
  assert.equal(badge(), false);
  addCheck(run, { id: 'b', title: 'b', status: 'fail', evidence: [writeEvidence(run, 'b', 'x')] });
  assert.equal(verdict(run).text, 'Not ready yet: 1 check failed, 1 serious problem in the code review');
});

test('a run that only read files gets no badge', (t) => {
  const run = begin(t);
  addCheck(run, { id: 'source:x', title: 'x', area: 'Source code', status: 'pass', evidence: [writeEvidence(run, 'x', 'x')] });
  assert.ok(!writeReport(run).some((f) => f.endsWith('badge.svg')));
});

test('a later review says "no longer seen", never "fixed"', (t) => {
  const old = begin(t), now = begin(t), here = { reason: 'x', file: 'api/main.py', line: 1 };
  addReview(old, [problem(), problem({ id: 'cors' }), problem({ id: 'csrf' }), { id: 'retries', status: 'handled', ...here }]);
  addReview(now, [{ id: 'timeouts', status: 'handled', ...here }, problem({ id: 'cors' }), problem({ id: 'retries' })]);
  const c = compareReview(old, now);
  assert.deepEqual(Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.map((r) => r.id)])), { gone: ['timeouts'], still: ['cors'], unclear: ['csrf'], added: ['retries'] });
  for (const r of text(now, { baseline: old })) assert.ok(/No longer seen/.test(r) && !/Fixed[^<]*Time limits/.test(r));
  const none = begin(t);
  assert.deepEqual(compareReview(none, now), { gone: [], still: [], unclear: [], added: [] });
  assert.equal(compareReview(old, none).unclear.length, 3);
});

test('review text cannot add HTML to the report', (t) => {
  const evil = '<img src=x onerror=alert(1)><script>';
  const run = begin(t, { 'a<b>.js': `${evil}\n` });
  addReview(run, [problem({ file: 'a<b>.js', line: 1, reason: evil, fix: evil }), problem({ id: 'cors', file: undefined, line: undefined, searched: evil })]);
  for (const r of text(run)) assert.ok(!/<script>|<img src=x/.test(r.replace(/`[^`\n]*`/g, '')));
});

test('each review agent has its own group and can only read', () => {
  const rules = new Set();
  for (const g of Object.keys(GROUPS)) {
    const [, front, body] = fs.readFileSync(path.join(ROOT, `agents/review-${g}.md`), 'utf8').split('---\n');
    assert.match(front, new RegExp(`^name: review-${g}$`, 'm'));
    assert.match(front, /^tools: Read, Grep, Glob$/m);
    rules.add(body.slice(body.indexOf('## Rules')));
  }
  assert.equal(rules.size, 1, 'the rules must be the same for every agent');
  assert.equal(fs.readdirSync(path.join(ROOT, 'agents')).length, 4);
});

test('both skills use the same review steps, and start says how large the project is', (t) => {
  for (const s of ['check', 'review', 'retest']) assert.ok(fs.readFileSync(path.join(ROOT, `skills/${s}/SKILL.md`), 'utf8').includes('references/code-review.md'), s);
  const steps = fs.readFileSync(path.join(ROOT, 'skills/check/references/code-review.md'), 'utf8');
  for (const g of Object.keys(GROUPS)) assert.ok(steps.includes(`launchchecks:review-${g}`));
  const run = begin(t);
  const r = spawnSync('node', [CLI, 'start', run.source, '--out', tmp(t)], { encoding: 'utf8' });
  assert.match(r.stdout, /"codeFiles": 1\b/);
});

test('a problem can name more places, and each one is checked', (t) => {
  const run = begin(t);
  addReview(run, [problem({ also: ['api/main.py:5', `${path.join(run.source, 'api/main.py')}:1-2`] })]);
  assert.deepEqual(get(run, 'timeouts').also, ['api/main.py:5', 'api/main.py:1-2']);
  for (const r of text(run)) assert.ok(r.includes('api/main.py:5'));
  for (const also of [['api/main.py:99'], ['../x:1'], ['api/main.py'], 'api/main.py:1', [5]]) assert.throws(() => addReview(run, [problem({ also })]), /timeouts/, JSON.stringify(also));
});
