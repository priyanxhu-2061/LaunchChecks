// One launch check = one folder: results.json plus an evidence file for every result.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { redact } from './secrets.mjs';

export const STATUSES = ['pass', 'fail', 'unchecked'];
export class UserError extends Error {}

export function parseTarget(target) {
  const m = /^(?:https:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9._-]+?)(?:\.git)?(?:\/tree\/([A-Za-z0-9._\/-]+?))?\/?$/.exec(target);
  if (m) {
    if (/^\.+$/.test(m[2]) || m[3]?.startsWith('-')) throw new UserError(`Not a valid GitHub address: ${target}`);
    return { kind: 'github', owner: m[1], repo: m[2], branch: m[3], url: `https://github.com/${m[1]}/${m[2]}` };
  }
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) return { kind: 'folder', path: path.resolve(target) };
  throw new UserError(`"${target}" is neither a GitHub repo link (https://github.com/owner/repo) nor an existing folder.`);
}

const git = (cwd, ...args) => {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
};

export function startRun(target, { out = 'launchchecks-output', now = new Date() } = {}) {
  const t = parseTarget(target);
  const name = t.kind === 'github' ? `${t.owner}-${t.repo}` : path.basename(t.path);
  const dir = path.resolve(out, name, now.toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  let source = t.path;
  if (t.kind === 'github') {
    source = path.join(dir, 'source');
    try {
      execFileSync('git', ['clone', '--depth', '1', ...(t.branch ? ['--branch', t.branch] : []), '--', t.url, source],
        { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    } catch (e) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new UserError(`Could not clone ${t.url}: ${String(e.stderr || e.message).trim()}`);
    }
  }
  const run = {
    dir, source, target: t.url || t.path, name: t.kind === 'github' ? `${t.owner}/${t.repo}` : name, branch: t.branch,
    commit: git(source, 'rev-parse', 'HEAD') || null, uncommittedChanges: t.kind === 'folder' && git(source, 'status', '--porcelain') !== '',
    startedAt: now.toISOString(), checks: [],
  };
  save(run);
  return run;
}

export function loadRun(dir) {
  const file = path.join(path.resolve(dir), 'results.json');
  if (!fs.existsSync(file)) throw new UserError(`No launch check found in ${dir}`);
  return { ...JSON.parse(fs.readFileSync(file, 'utf8')), dir: path.resolve(dir) };
}
export const save = (run) => fs.writeFileSync(path.join(run.dir, 'results.json'), `${JSON.stringify(run, null, 2)}\n`);

const evidenceName = (id, ext) => `evidence/${id.replace(/[^A-Za-z0-9._-]+/g, '_')}${ext}`;
export function writeEvidence(run, id, text) {
  const rel = evidenceName(id, '.log');
  fs.writeFileSync(path.join(run.dir, rel), redact(text));
  return rel;
}

// Every result goes through here, so nothing can pass or fail without proof.
export function addCheck(run, check) {
  if (!check.id || !check.title) throw new UserError('A check needs an id and a title.');
  if (!STATUSES.includes(check.status)) throw new UserError(`Status must be one of: ${STATUSES.join(', ')}`);
  if (check.status === 'unchecked' && !check.note) throw new UserError('Say why it could not be checked (note).');
  if (check.status !== 'unchecked') {
    const proof = (check.evidence || []).filter((e) => { try { return fs.statSync(path.join(run.dir, e)).size > 0; } catch { return false; } });
    if (!proof.length) throw new UserError(`"${check.title}" cannot be marked ${check.status} without evidence.`);
  }
  const entry = { area: 'General', severity: check.status === 'fail' ? 'medium' : undefined, ...check, note: check.note && redact(check.note), checkedAt: new Date().toISOString() };
  const i = run.checks.findIndex((c) => c.id === check.id);
  if (i >= 0) run.checks[i] = entry; else run.checks.push(entry);
  save(run);
  return entry;
}

export function recordManual(run, { evidence = [], ...check }) {
  const old = run.checks.find((c) => c.id === check.id);
  if (old?.status === 'fail' && check.status === 'pass') {
    throw new UserError(`"${check.id}" already failed in this run. Fix it, then start a retest, so the report shows both results.`);
  }
  const copied = evidence.map((file, i) => {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new UserError(`Evidence file not found: ${file}`);
    const ext = path.extname(file).toLowerCase() || '.log';
    const rel = evidenceName(`${check.id}-${i + 1}`, ext);
    if (/^\.(png|jpe?g|webp|gif)$/.test(ext)) fs.copyFileSync(file, path.join(run.dir, rel));
    else fs.writeFileSync(path.join(run.dir, rel), redact(fs.readFileSync(file, 'utf8')));
    return rel;
  });
  return addCheck(run, { ...check, evidence: copied });
}

export function hasTool(tool) {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  return (process.env.PATH || '').split(path.delimiter).some((d) => d && exts.some((x) => {
    try { const f = path.join(d, tool + x); fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; }
  }));
}

// The tested app never sees the tester's API keys: only these variables are handed over.
const SAFE_ENV = /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_.*|TERM|TMPDIR|TEMP|TMP|TZ|SystemRoot|ComSpec|PATHEXT|APPDATA|LOCALAPPDATA|USERPROFILE|ProgramFiles.*|ProgramData|JAVA_HOME|GOPATH|GOROOT|GOFLAGS|CARGO_HOME|RUSTUP_HOME|DOTNET_ROOT|ANDROID_HOME|NVM_DIR|https?_proxy|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|REQUESTS_CA_BUNDLE|PIP_CERT|CARGO_HTTP_CAINFO)$/i;
export const safeEnv = (extra = {}) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => SAFE_ENV.test(k))), CI: 'true', ...extra });

export function killTree(child) {
  if (child.exitCode !== null && process.platform === 'win32') return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGKILL');
  } catch { /* already gone */ }
}

export function runCommand(cmd, { cwd, timeoutMs }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, { cwd, shell: true, detached: process.platform !== 'win32', env: safeEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', stdout = '', timedOut = false;
    const take = (d, isOut) => { const s = d.toString(); if (output.length < 5e6) output += s; if (isOut && stdout.length < 2e7) stdout += s; };
    child.stdout.on('data', (d) => take(d, true));
    child.stderr.on('data', (d) => take(d, false));
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: 127, output: String(e), stdout, timedOut }); });
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code: code ?? `signal ${signal}`, output, stdout, timedOut }); });
  });
}

const LABEL = { install: 'Installing dependencies', lint: 'Code checks (lint)', types: 'Type checks', build: 'Build', test: 'Automated tests', audit: 'Known dependency vulnerabilities' };
const SEVERITY = { install: 'high', build: 'high', test: 'high', types: 'medium', audit: 'medium', lint: 'low' };

// Turns a finished command into pass, fail or unchecked.
export function judge(step, r) {
  if (r.timedOut) return { status: 'unchecked', note: 'It ran out of time before finishing.' };
  if (r.code === 127 || r.code === 9009) return { status: 'unchecked', note: 'A program it needs is not installed here.' };
  if (step.kind === 'audit' && step.cmd.startsWith('npm audit')) {
    let v; try { v = JSON.parse(r.stdout).metadata.vulnerabilities; } catch { return { status: 'unchecked', note: 'The npm audit service could not be reached.' }; }
    const n = v.high + v.critical;
    return n ? { status: 'fail', note: `${n} dependencies have known high or critical vulnerabilities.` } : { status: 'pass' };
  }
  if (step.kind === 'test' && ((/-m pytest/.test(step.cmd) && r.code === 5) || (r.code === 0 && /\bRan 0 tests\b|\[no test files\](?![\s\S]*^ok\s)/m.test(r.output)))) {
    return { status: 'unchecked', note: 'The project has no automated tests to run.' };
  }
  return r.code === 0 ? { status: 'pass' } : { status: 'fail', note: `The command stopped with an error (exit code ${r.code}).` };
}

export async function runSteps(run, detected, { timeoutMs = 600000, only, log = () => {} } = {}) {
  const installs = {};
  for (const p of detected.projects) {
    const area = `${p.dir || 'Main project'} (${p.ecosystem}${p.role === 'other' ? '' : `, ${p.role}`})`;
    if (p.problem) addCheck(run, { id: `${p.id}:manifest`, area, title: 'Project file', status: 'fail', severity: 'high', note: p.problem, evidence: [writeEvidence(run, `${p.id}:manifest`, `${p.manifest}: ${p.problem}`)] });
    if (!p.problem && p.ecosystem !== 'Static website' && !p.steps.some((s) => s.kind === 'test')) {
      addCheck(run, { id: `${p.id}:test`, area, title: LABEL.test, status: 'unchecked', note: 'The project has no automated tests that we could find.' });
    }
    for (const step of p.steps) {
      if (only && !only.includes(step.kind) && step.kind !== 'install') continue;
      const base = { id: step.id, area, title: LABEL[step.kind], severity: SEVERITY[step.kind] };
      const put = (r) => { const c = addCheck(run, { ...base, ...r, severity: r.status === 'fail' ? base.severity : undefined }); log(`${c.status.padEnd(9)} ${c.id}${c.note ? `  ${c.note}` : ''}`); return c; };
      const upstream = installs[p.needsInstallFrom ?? p.dir];
      if (upstream?.[p.ecosystem] === false && step.kind !== 'install') { put({ status: 'unchecked', note: 'Skipped, because the dependencies did not install.' }); continue; }
      if (!hasTool(step.tool)) {
        put({ status: 'unchecked', note: `${step.tool} is not installed on the testing computer.` });
        if (step.kind === 'install') (installs[p.dir] ||= {})[p.ecosystem] = false;
        continue;
      }
      const cmd = step.cmd.replaceAll('{venv}', path.join(run.dir, `venv-${p.id}`));
      log(`running   ${step.id}: ${step.cmd}`);
      const r = await runCommand(cmd, { cwd: path.join(run.source, p.dir), timeoutMs });
      const verdict = judge(step, r);
      const evidence = [writeEvidence(run, step.id, `$ ${cmd}\n(in ${p.dir || '.'})\n\n${r.output}\n[exit code ${r.code}${r.timedOut ? ', timed out' : ''}]\n`)];
      put({ ...verdict, evidence, command: step.cmd });
      if (step.kind === 'install') (installs[p.dir] ||= {})[p.ecosystem] = verdict.status === 'pass';
    }
  }
}
