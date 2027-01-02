import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { GROUPS, TOPICS } from '../lib/topics.mjs';
import { addReview } from '../lib/review.mjs';
import { loadRun, startRun, UserError } from '../lib/run.mjs';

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
