// A code review: answers from reading the code. They are kept apart from checks, which need proof from running it.
import fs from 'node:fs';
import path from 'node:path';
import { save, UserError } from './run.mjs';
import { redact } from './secrets.mjs';
import { TOPICS } from './topics.mjs';

const STATUSES = ['problem', 'handled', 'not-needed', 'cannot-tell'];
const SEVERITIES = ['high', 'medium', 'low'];
const filled = (s) => typeof s === 'string' && s.trim() !== '';

// Known key formats, anything that is named like a secret, and long quoted text without spaces.
const hide = (line) => redact(line)
  .replace(/(["'`])[^\s"'`]{8,}\1/g, '$1[hidden]$1')
  .replace(/(\w*(?:secret|token|passw(?:or)?d|pwd|api_?key)\w*\s*[=:]\s*)(?!["'`]\[hidden\])\S.*$/i, '$1[hidden]');

// Finds the place in the project, so that an answer cannot point to code that does not exist.
function locate(run, a, refuse) {
  if (!filled(a.file)) refuse('needs the file it is about');
  const root = fs.realpathSync(run.source);
  let full;
  try { full = fs.realpathSync(path.resolve(root, a.file)); } catch { refuse(`names a file that does not exist: ${a.file}`); }
  const rel = path.relative(root, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) refuse('names a file outside the project');
  if (!fs.statSync(full).isFile()) refuse(`does not name a file: ${a.file}`);
  const m = /^(\d+)(?:-(\d+))?$/.exec(String(a.line ?? ''));
  const first = Number(m?.[1]), last = Number(m?.[2] ?? first);
  const lines = fs.readFileSync(full, 'utf8').replace(/\n$/, '').split('\n');
  if (!m || first < 1 || last < first || last > lines.length) refuse(`names a line that does not exist in ${a.file}: ${a.line}`);
  return { file: rel.split(path.sep).join('/'), line: first === last ? String(first) : `${first}-${last}`, text: lines[first - 1] };
}

function readAnswer(run, a) {
  const topic = TOPICS.find((t) => t.id === a?.id);
  if (!topic) throw new UserError(`Unknown review topic: ${a?.id}`);
  const refuse = (why) => { throw new UserError(`The answer for "${a.id}" ${why}.`); };
  if (!STATUSES.includes(a.status)) refuse(`needs a status: ${STATUSES.join(', ')}`);
  if (!filled(a.reason)) refuse('needs a reason');
  const out = { id: topic.id, group: topic.group, title: topic.title, status: a.status, reason: redact(a.reason) };
  if (a.status === 'problem') {
    if (!SEVERITIES.includes(a.severity)) refuse(`needs a severity: ${SEVERITIES.join(', ')}`);
    if (!filled(a.fix)) refuse('needs a fix');
    Object.assign(out, { severity: a.severity, fix: redact(a.fix) });
  }
  // Something missing everywhere has no line. Then the answer says what was searched for.
  if (a.status === 'problem' && !a.file && filled(a.searched)) out.searched = redact(a.searched);
  else if (a.status === 'problem' || a.status === 'handled' || a.file) {
    const { text, ...place } = locate(run, a, refuse);
    Object.assign(out, place);
    if (topic.id !== 'secrets-in-code') out.quote = hide(text.trim()).slice(0, 200);
  }
  if (a.also !== undefined) {
    if (!Array.isArray(a.also)) refuse('needs "also" to be a list');
    out.also = a.also.map((x) => {
      const m = /^(.+):([\d-]+)$/.exec(String(x));
      if (!m) refuse(`has a place in "also" that is not written as file:line: ${x}`);
      const p = locate(run, { file: m[1], line: m[2] }, refuse);
      return `${p.file}:${p.line}`;
    });
  }
  return out;
}

export function addReview(run, answers) {
  if (!Array.isArray(answers)) throw new UserError('Review answers must be a JSON list.');
  const read = new Map();
  for (const a of answers) {
    const answer = readAnswer(run, a);
    if (read.has(answer.id)) throw new UserError(`There are two answers for "${answer.id}".`);
    read.set(answer.id, answer);
  }
  const old = new Map((run.review || []).map((r) => [r.id, r]));
  run.review = TOPICS.map((t) => read.get(t.id) || old.get(t.id)
    || { id: t.id, group: t.group, title: t.title, status: 'cannot-tell', reason: 'Not reviewed.' });
  save(run);
  return run.review;
}
