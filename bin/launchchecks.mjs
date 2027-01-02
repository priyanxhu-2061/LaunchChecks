#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { detect } from '../lib/detect.mjs';
import { loadRun, recordManual, runSteps, save, startRun, UserError } from '../lib/run.mjs';
import { scan } from '../lib/scan.mjs';
import { addReview } from '../lib/review.mjs';
import { GROUPS, TOPICS } from '../lib/topics.mjs';
import { probe, request } from '../lib/browser.mjs';
import { compare, compareReview, verdict, writeReport } from '../lib/report.mjs';

const HELP = `LaunchChecks

  start <github link or folder> [--out DIR]     get the code, detect the stack, run the read-only checks
  run --run DIR --allow-code [--only test,build] [--timeout SECONDS]
                                                install, build, test and audit every project found
  probe --run DIR --url URL [--start CMD] [--cwd DIR] [--port N] [--pages /,/login] [--max-pages N]
                                                open the running app in a real browser
  request --run DIR --id ID --title TEXT --url URL [--method M] [--header "N: v"] [--body TEXT | --body-file F]
          [--expect-status 200,201] [--expect-text T] [--reject-text T] [--area A] [--severity high|medium|low]
                                                send one request to the backend and check the answer
  record --run DIR --id ID --title TEXT --status pass|fail|unchecked [--evidence FILE] [--note T] [--steps T]
         [--fix T] [--area A] [--severity high|medium|low]
                                                add a check done another way, with its proof
  topics [--group data|access|failure|upkeep]   list what a code review looks at
  review --run DIR --file ANSWERS.json [--file MORE.json]
                                                store the answers of a code review, after checking every file and line
  report --run DIR [--baseline DIR] [--config FILE]
                                                write report.html and report.md
  show --run DIR                                print the results so far

probe and request only accept addresses on this computer unless you add --i-have-permission.`;

const S = { type: 'string' }, B = { type: 'boolean' }, M = { type: 'string', multiple: true };
const options = { out: S, run: S, only: S, timeout: S, 'allow-code': B, url: S, start: S, cwd: S, port: S, pages: S, 'max-pages': S, id: S, title: S, method: S, header: M, body: S, 'body-file': S,
  'expect-status': S, 'expect-text': S, 'reject-text': S, area: S, severity: S, status: S, evidence: M, note: S, steps: S, fix: S, baseline: S, config: S, group: S, file: M, 'i-have-permission': B, help: B };

const need = (v, ...names) => { for (const n of names) if (!v[n]) throw new UserError(`Missing --${n}`); };
const number = (v, name, fallback) => { if (v === undefined) return fallback; const n = Number(v); if (!(n > 0)) throw new UserError(`--${name} must be a number above 0`); return n; };
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const reviewLine = (r) => `${r.status.padEnd(11)} ${r.id}${r.severity ? ` (${r.severity})` : ''}${r.file ? ` ${r.file}:${r.line}` : ''}: ${r.reason}`;
const line = (c) => `${c.status.padEnd(9)} ${c.id}: ${c.title}${c.note ? ` (${c.note})` : ''}`;

async function main() {
  let parsed;
  try { parsed = parseArgs({ options, allowPositionals: true }); } catch (e) { throw new UserError(e.message); }
  const { values: v, positionals: [cmd, target] } = parsed;
  if (!cmd || v.help) return console.log(HELP);
  if (v.severity && !['high', 'medium', 'low'].includes(v.severity)) throw new UserError('--severity must be high, medium or low');
  if (cmd === 'topics') {
    if (v.group && !GROUPS[v.group]) throw new UserError(`--group must be one of: ${Object.keys(GROUPS).join(', ')}`);
    return console.log(TOPICS.filter((t) => !v.group || t.group === v.group).map((t) => `${t.id}: ${t.title}. ${t.look}`).join('\n'));
  }
  if (cmd === 'start') {
    if (!target) throw new UserError('Give a GitHub repo link or a folder.');
    const run = startRun(target, { out: v.out });
    run.detected = detect(run.source);
    save(run);
    scan(run, run.detected);
    const d = run.detected;
    console.log(JSON.stringify({ run: run.dir, source: run.source, commit: run.commit, languages: d.languages, codeFiles: d.languages.reduce((n, l) => n + l.files, 0), truncated: d.truncated, docker: d.docker,
      projects: d.projects.map((p) => ({ dir: p.dir || '.', ecosystem: p.ecosystem, role: p.role, frameworks: p.frameworks, start: p.start, commands: p.steps.map((s) => s.cmd) })) }, null, 2));
    return console.log(run.checks.map(line).join('\n'));
  }
  if (!['run', 'probe', 'request', 'record', 'review', 'report', 'show'].includes(cmd)) throw new UserError(`Unknown command: ${cmd}\n\n${HELP}`);
  need(v, 'run');
  const run = loadRun(v.run);
  if (cmd === 'run') {
    if (!v['allow-code']) throw new UserError("This runs the project's own code on this computer. Add --allow-code once the user has agreed.");
    await runSteps(run, run.detected, { timeoutMs: number(v.timeout, 'timeout', 600) * 1000, only: v.only?.split(','), log: console.log });
  } else if (cmd === 'probe') {
    need(v, 'url');
    if (v.start && !v['allow-code']) throw new UserError("--start runs the project's own code. Add --allow-code once the user has agreed.");
    await probe(run, { url: v.url, start: v.start, cwd: path.resolve(run.source, v.cwd || '.'), port: v.port, pages: v.pages?.split(','), maxPages: number(v['max-pages'], 'max-pages', 10), permission: v['i-have-permission'] });
    console.log(run.checks.filter((c) => c.id.startsWith('browser:')).map(line).join('\n'));
  } else if (cmd === 'request') {
    need(v, 'id', 'title', 'url');
    console.log(line(await request(run, clean({ id: v.id, title: v.title, url: v.url, method: v.method, headers: v.header, body: v.body, bodyFile: v['body-file'], expectStatus: v['expect-status'], expectText: v['expect-text'], rejectText: v['reject-text'], area: v.area, severity: v.severity, permission: v['i-have-permission'] }))));
  } else if (cmd === 'record') {
    need(v, 'id', 'title', 'status');
    console.log(line(recordManual(run, clean({ id: v.id, title: v.title, status: v.status, evidence: v.evidence, note: v.note, steps: v.steps, fix: v.fix, area: v.area, severity: v.severity }))));
  } else if (cmd === 'review') {
    need(v, 'file');
    const answers = v.file.flatMap((f) => {
      if (!fs.existsSync(f)) throw new UserError(`File not found: ${f}`);
      try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { throw new UserError(`${f} is not valid JSON`); }
    });
    const review = addReview(run, answers), count = (s) => review.filter((r) => r.status === s).length;
    console.log(review.map(reviewLine).join('\n'));
    console.log(`\n${count('problem')} problem${count('problem') === 1 ? '' : 's'}, ${count('handled')} handled, ${count('not-needed')} not needed, ${count('cannot-tell')} could not tell`);
  } else if (cmd === 'report') {
    const file = v.config || 'launchchecks.config.json';
    if (v.config && !fs.existsSync(file)) throw new UserError(`Settings file not found: ${file}`);
    let config = {};
    if (fs.existsSync(file)) try { config = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new UserError(`${file} is not valid JSON`); }
    const baseline = v.baseline && loadRun(v.baseline);
    if (baseline && baseline.target !== run.target) throw new UserError(`The earlier check is for ${baseline.target}, not ${run.target}.`);
    console.log(`${verdict(run).text}\n${writeReport(run, { config, baseline }).join('\n')}`);
    if (baseline) console.log(Object.entries(compare(baseline, run)).map(([k, x]) => `${k}: ${x.length}`).join(', '));
    if (baseline?.review) console.log(`code review: ${Object.entries(compareReview(baseline, run)).map(([k, x]) => `${k}: ${x.length}`).join(', ')}`);
  } else console.log(`${verdict(run).text}\n${[...run.checks.map(line), ...(run.review || []).map(reviewLine)].join('\n')}`);
}

main().catch((e) => { console.error(e instanceof UserError ? e.message : e); process.exitCode = 1; });
