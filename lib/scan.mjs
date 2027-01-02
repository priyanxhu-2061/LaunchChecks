// Checks that only read files, so they are safe before anyone agrees to run the app's code.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { walk } from './detect.mjs';
import { SECRET_PATTERNS } from './secrets.mjs';
import { addCheck, hasTool, safeEnv, writeEvidence } from './run.mjs';

const MAX_SIZE = 1024 * 1024;

export function sourceFiles(root) {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-prefix'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean);
    if (top === '' && files.length) return files.filter((f) => { try { return fs.lstatSync(path.join(root, f)).isFile(); } catch { return false; } });
  } catch { /* not a git repo */ }
  return walk(root).files;
}

export function scanFiles(root) {
  const secrets = [], envFiles = [], publicNames = [];
  let read = 0, skipped = 0;
  const files = sourceFiles(root);
  for (const f of files) {
    const base = path.posix.basename(f);
    if (/^\.env(\..+)?$/.test(base) && !/example|sample|template|dist/i.test(base)) envFiles.push(f);
    const full = path.join(root, f);
    if (fs.statSync(full).size > MAX_SIZE) { skipped++; continue; }
    const buf = fs.readFileSync(full);
    if (buf.includes(0)) continue;
    read++;
    const text = buf.toString('utf8');
    const line = (i) => text.slice(0, i).split('\n').length;
    for (const [name, re] of SECRET_PATTERNS) for (const m of text.matchAll(re)) {
      // Old Amazon product links carry the key ID of the site that made them. Every visitor can see it, and it is not a secret.
      if (name === 'AWS access key' && text.slice(0, m.index).endsWith('SubscriptionId=')) continue;
      secrets.push({ file: f, line: line(m.index), kind: name });
    }
    for (const m of text.matchAll(/\b(?:NEXT_PUBLIC|VITE|REACT_APP|NUXT_PUBLIC|EXPO_PUBLIC|PUBLIC)_[A-Z0-9_]*(?:SECRET|PRIVATE|SERVICE_ROLE|PASSWORD)[A-Z0-9_]*\b/g)) publicNames.push({ file: f, line: line(m.index), kind: m[0] });
  }
  return { files, read, skipped, secrets, envFiles, publicNames };
}

const PY = 'import ast,json,sys\nbad=[]\nfor f in sys.stdin.read().split("\\0"):\n  if not f: continue\n  try: ast.parse(open(f,"rb").read(),f)\n  except (SyntaxError,ValueError) as e: bad.append([f,str(e)])\nprint(json.dumps({"version":sys.version_info[:2],"bad":bad}))';

// The oldest Python each folder says it needs.
const PY_VERSION = {
  'pyproject.toml': /^\s*(?:requires-python|python)\s*=\s*["']([^"']+)/m,
  'setup.py': /python_requires\s*=\s*["']([^"']+)/,
  'setup.cfg': /^\s*python_requires\s*=\s*(.+)/m,
  Pipfile: /^\s*python_(?:full_)?version\s*=\s*["']([^"']+)/m,
  '.python-version': /^\s*([\d.]+)/,
  'runtime.txt': /^\s*python-([\d.]+)/,
};
function neededPython(root, file) {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    for (const [name, re] of Object.entries(PY_VERSION)) {
      let text; try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
      const m = /(?:^|>=|~=|==|\^|~|>)\s*(\d+)\.(\d+)/.exec(re.exec(text)?.[1] ?? '');
      if (m) return [Number(m[1]), Number(m[2])];
    }
    if (dir === root || dir === path.dirname(dir)) return null;
  }
}
const newer = (a, b) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);
const SYNTAX = [
  ['Python', /\.py$/, process.platform === 'win32' ? 'python' : 'python3', null],
  ['PHP', /\.php$/, 'php', ['-l']],
  ['Ruby', /\.rb$/, 'ruby', ['-c']],
  ['Shell', /\.(sh|bash)$/, 'bash', ['-n']],
  ['JavaScript module', /\.(mjs|cjs)$/, 'node', ['--check']],
];
const MAX_SYNTAX = 500;

export function scan(run, detected) {
  const root = run.source;
  const r = scanFiles(root);
  const list = (items) => items.map((i) => `${i.file}:${i.line}  ${i.kind}`).join('\n');
  const scope = `Files read: ${r.read}. Files over 1 MB skipped: ${r.skipped}. Only the current files were read, not older versions in git history.`;
  const put = (id, title, items, bad, extra = {}) => addCheck(run, {
    id, area: 'Source code', title, status: items.length ? 'fail' : 'pass', severity: items.length ? 'high' : undefined,
    note: items.length ? bad : undefined, evidence: [writeEvidence(run, id, `${scope}\n\n${items.length ? (typeof items[0] === 'string' ? items.join('\n') : list(items)) : 'Nothing found.'}\n`)], ...extra,
  });
  put('source:secrets', 'Secret keys in the code', r.secrets, `${r.secrets.length} possible secret keys found. Replace them at the provider, because removing them from the code is not enough.`);
  put('source:env-files', 'Environment files in the project', r.envFiles, `Files that usually hold passwords are part of the project: ${r.envFiles.join(', ')}`);
  put('source:public-secrets', 'Secrets named as public browser settings', r.publicNames, 'Settings with these names are sent to every visitor, but they are named like secrets.');

  const unlocked = detected.projects.filter((p) => p.noLockfile).map((p) => p.manifest);
  if (detected.projects.some((p) => p.ecosystem === 'JavaScript/TypeScript')) {
    put('source:lockfile', 'Locked JavaScript dependency versions', unlocked, 'Without a lockfile, each install can bring different versions.', unlocked.length ? { severity: 'medium' } : {});
  }

  for (const [lang, re, tool, args] of SYNTAX) {
    const files = r.files.filter((f) => re.test(f));
    if (!files.length) continue;
    const id = `syntax:${lang.toLowerCase().replace(/\W+/g, '-')}`;
    const title = `${lang} syntax`;
    if (!hasTool(tool)) { addCheck(run, { id, area: 'Source code', title, status: 'unchecked', note: `${tool} is not installed on the testing computer.` }); continue; }
    const abs = files.slice(0, args ? MAX_SYNTAX : undefined).map((f) => path.join(root, f));
    const opts = { cwd: run.dir, encoding: 'utf8', env: safeEnv(), maxBuffer: 1e8, timeout: 120000 };
    let bad = [], tooNew = [], needs, has;
    if (!args) {
      const p = spawnSync(tool, ['-I', '-c', PY], { ...opts, input: abs.join('\0') });
      let r; try { r = JSON.parse(p.stdout); } catch { addCheck(run, { id, area: 'Source code', title, status: 'unchecked', note: 'Python could not read the files.' }); continue; }
      has = r.version;
      for (const [f, why] of r.bad) {
        const need = neededPython(root, f), old = need && newer(need, has);
        (old ? tooNew : bad).push(`${f}: ${why}`);
        if (old && (!needs || newer(need, needs))) needs = need;
      }
    } else for (const f of abs) { const p = spawnSync(tool, [...args, f], opts); if (p.status !== 0) bad.push(`${p.stdout || ''}${p.stderr || p.error || ''}`.trim()); }
    const partial = abs.length < files.length ? ` Only the first ${abs.length} of ${files.length} files were checked.` : '';
    const tooOld = needs && `The app needs Python ${needs.join('.')} or newer, and this computer has ${has.join('.')}, so ${tooNew.length} file${tooNew.length === 1 ? '' : 's'} could not be checked.`;
    const found = [...bad, ...(tooNew.length ? [tooOld, ...tooNew] : [])];
    addCheck(run, { id, area: 'Source code', title, status: bad.length ? 'fail' : partial || tooNew.length ? 'unchecked' : 'pass', severity: bad.length ? 'high' : undefined,
      note: (bad.length ? 'Some files have syntax errors.' : tooNew.length ? tooOld : '') + partial || undefined,
      evidence: [writeEvidence(run, id, `Checked ${abs.length} files with ${tool}${has ? ` ${has.join('.')}` : ''}.\n${found.join('\n').replaceAll(`${root}${path.sep}`, '') || 'No syntax errors.'}\n`)] });
  }
}
