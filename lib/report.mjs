import fs from 'node:fs';
import path from 'node:path';
import { GROUPS } from './topics.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const RANK = { high: 0, medium: 1, low: 2 };
const LABEL = { pass: 'Passed', fail: 'Failed', unchecked: 'Not checked' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function verdict(run) {
  const n = { pass: 0, fail: 0, unchecked: 0 };
  for (const c of run.checks) n[c.status]++;
  const serious = (run.review || []).filter((r) => r.status === 'problem' && r.severity === 'high').length;
  if (n.fail || serious) {
    const why = [n.fail && `${plural(n.fail, 'check')} failed`, serious && `${plural(serious, 'serious problem')} in the code review`].filter(Boolean);
    return { ...n, state: 'fail', text: `Not ready yet: ${why.join(', ')}` };
  }
  if (!n.pass && !n.fail) return { ...n, state: 'none', text: 'Nothing has been checked yet' };
  if (n.unchecked) return { ...n, state: 'partial', text: `${plural(n.pass, 'check')} passed, ${n.unchecked} not checked` };
  return { ...n, state: 'pass', text: n.pass === 1 ? 'The check passed' : `All ${n.pass} checks passed` };
}

export function compare(before, after) {
  const old = new Map(before.checks.map((c) => [c.id, c]));
  const now = new Map(after.checks.map((c) => [c.id, c]));
  const failedBefore = before.checks.filter((c) => c.status === 'fail');
  return {
    fixed: failedBefore.filter((c) => now.get(c.id)?.status === 'pass'),
    still: failedBefore.filter((c) => now.get(c.id)?.status === 'fail'),
    notRetested: failedBefore.filter((c) => !now.has(c.id) || now.get(c.id).status === 'unchecked'),
    newProblems: after.checks.filter((c) => c.status === 'fail' && old.get(c.id)?.status !== 'fail'),
  };
}

// A review can be wrong, so a problem that disappears is "no longer seen" and not "fixed".
export function compareReview(before, after) {
  if (!before.review) return { gone: [], still: [], unclear: [], added: [] };
  const old = new Map(before.review.map((r) => [r.id, r.status]));
  const now = new Map((after.review || []).map((r) => [r.id, r.status]));
  const had = before.review.filter((r) => r.status === 'problem');
  return {
    gone: had.filter((r) => ['handled', 'not-needed'].includes(now.get(r.id))),
    still: had.filter((r) => now.get(r.id) === 'problem'),
    unclear: had.filter((r) => ['cannot-tell', undefined].includes(now.get(r.id))),
    added: (after.review || []).filter((r) => r.status === 'problem' && old.get(r.id) !== 'problem'),
  };
}
const REVIEW_CHANGES = { gone: 'No longer seen in the code review', still: 'Still seen in the code review', added: 'New in the code review', unclear: 'Seen before, not clear in this code review' };

const REVIEW_INTRO = 'These answers come from reading the code, not from running it. They can be wrong, and a review can miss problems.';
const REVIEW_LABEL = { problem: 'Problem', handled: 'Looks handled', 'not-needed': 'Not needed', 'cannot-tell': 'Could not tell' };
const REVIEW_COLOR = { problem: 'fail', handled: 'seen', 'not-needed': 'seen', 'cannot-tell': 'unchecked' };
const REVIEW_ORDER = ['problem', 'handled', 'cannot-tell', 'not-needed'];
const sortReview = (rs) => [...rs].sort((a, b) => REVIEW_ORDER.indexOf(a.status) - REVIEW_ORDER.indexOf(b.status) || (RANK[a.severity] ?? 0) - (RANK[b.severity] ?? 0));
const place = (r) => (r.file ? [`${r.file}:${r.line}`, ...(r.also || [])].join(', ') : r.searched ? `Searched for: ${r.searched}` : '');

export function guaranteeText(run, config) {
  const limits = 'This report covers only the checks listed, on this version of the code. It does not guarantee that the app is fully secure or free of bugs, because no test can prove that. Changes made after this date are not covered.';
  const promise = config.guarantee && config.business
    ? `If a problem covered by a check marked "Passed" was present in this version and we missed it, ${config.business} will retest it for free or refund the fee paid for this report.`
      + (run.review ? ' This does not cover the code review.' : '') : '';
  return { promise, limits };
}

const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const version = (run) => `${run.commit ? run.commit.slice(0, 7) : 'no version recorded'}${run.uncommittedChanges ? ' plus unsaved changes' : ''}`;
const sortFails = (cs) => [...cs].sort((a, b) => (RANK[a.severity] ?? 1) - (RANK[b.severity] ?? 1));
const stack = (d) => (d ? { langs: d.languages.map((l) => l.name).join(', '), projects: d.projects.map((p) => ({ where: p.dir || 'Main folder', what: [p.ecosystem, ...(p.frameworks || [])].join(', '), role: p.role })) } : null);

export function markdown(run, { config = {}, baseline } = {}) {
  const v = verdict(run), g = guaranteeText(run, config), s = stack(run.detected);
  const md = (x) => String(x ?? '').replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/\n/g, ' ');
  const out = [`# Launch check: ${md(run.name)}`, '', `**${v.text}**`, '', `${day(run.startedAt)}, version ${version(run)}${config.business ? `, by ${md(config.business)}` : ''}`, ''];
  if (baseline) {
    const c = compare(baseline, run);
    out.push('## Since the last check', '');
    const r = compareReview(baseline, run);
    for (const [t, items] of [['Fixed', c.fixed], ['Still failing', c.still], ['New problems', c.newProblems], ['Failed before, not retested', c.notRetested], ...Object.entries(REVIEW_CHANGES).map(([k, t]) => [t, r[k]])]) if (items.length) out.push(`- **${t}:** ${items.map((i) => md(i.title)).join('; ')}`);
    out.push('');
  }
  const fails = sortFails(run.checks.filter((c) => c.status === 'fail'));
  if (fails.length) {
    out.push('## Fix these first', '');
    fails.forEach((c, i) => out.push(`${i + 1}. **${md(c.title)}** (${c.severity}, ${md(c.area)}). ${md(c.note)}${c.steps ? ` To repeat it: ${md(c.steps)}` : ''}${c.fix ? ` Suggested fix: ${md(c.fix)}` : ''}`));
    out.push('');
  }
  if (s) { out.push('## What the app is made of', '', `Languages: ${s.langs || 'none recognised'}`, ''); for (const p of s.projects) out.push(`- ${md(p.where)}: ${md(p.what)} (${p.role})`); out.push(''); }
  out.push('## Every check', '', '| Result | Area | Check | Details | Proof |', '|---|---|---|---|---|');
  for (const c of run.checks) out.push(`| ${LABEL[c.status]} | ${md(c.area)} | ${md(c.title)} | ${md(c.note)} | ${(c.evidence || []).map((e, i) => `[${i + 1}](${e})`).join(' ')} |`);
  if (run.review) {
    const code = (x) => `\`${md(x).replace(/`/g, "'").replace(/&lt;/g, '<')}\``;
    out.push('', '## Code review', '', REVIEW_INTRO, '', '| Result | Topic | Reason | Where | Suggested fix |', '|---|---|---|---|---|');
    for (const r of sortReview(run.review)) out.push(`| ${REVIEW_LABEL[r.status]}${r.severity ? ` (${r.severity})` : ''} | ${md(r.title)} | ${md(r.reason)} | ${place(r) ? code(place(r)) : ''}${r.quote ? ` ${code(r.quote)}` : ''} | ${md(r.fix)} |`);
  }
  out.push('', '## What this report covers', '', ...(g.promise ? [`**Our guarantee:** ${md(g.promise)}`, ''] : []), g.limits, '');
  return out.join('\n');
}

const MIME = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.gif': 'gif' };
function proofHtml(run, c) {
  return (c.evidence || []).map((e) => {
    const file = path.join(run.dir, e), type = MIME[path.extname(e).toLowerCase()];
    try {
      if (type) return `<figure><img alt="Screenshot for: ${esc(c.title)}" src="data:image/${type};base64,${fs.readFileSync(file).toString('base64')}"></figure>`;
      const t = fs.readFileSync(file, 'utf8');
      return `<pre>${esc(t.length > 8000 ? `${t.slice(0, 3000)}\n[... shortened, full version in ${e} ...]\n${t.slice(-5000)}` : t)}</pre>`;
    } catch { return `<p>Proof file missing: ${esc(e)}</p>`; }
  }).join('');
}

export function html(run, { config = {}, baseline } = {}) {
  const v = verdict(run), g = guaranteeText(run, config), s = stack(run.detected);
  const fails = sortFails(run.checks.filter((c) => c.status === 'fail'));
  const areas = [...new Set(run.checks.map((c) => c.area))];
  const cmp = baseline && compare(baseline, run);
  const row = (c) => `<details class="check ${c.status}"><summary><span class="tag">${LABEL[c.status]}</span><span class="t">${esc(c.title)}${c.note ? `<small>${esc(c.note)}</small>` : ''}</span></summary><div class="proof">${proofHtml(run, c) || '<p>No proof, because this was not checked.</p>'}</div></details>`;
  const reviewRow = (r) => `<details class="check ${REVIEW_COLOR[r.status]}"><summary><span class="tag">${REVIEW_LABEL[r.status]}</span><span class="t">${esc(r.title)}<small>${r.severity ? `${esc(r.severity[0].toUpperCase() + r.severity.slice(1))} priority. ` : ''}${esc(r.reason)}</small></span></summary><div class="proof"><p>${esc(GROUPS[r.group])}${place(r) ? `. ${esc(place(r))}` : ''}</p>${r.quote ? `<pre>${esc(r.quote)}</pre>` : ''}${r.fix ? `<p><b>Suggested fix:</b> ${esc(r.fix)}</p>` : ''}</div></details>`;
  const reviewCmp = baseline && compareReview(baseline, run);
  const cmpList = (t, items) => (items.length ? `<div><h3>${t} (${items.length})</h3><ul>${items.map((i) => `<li>${esc(i.title)}</li>`).join('')}</ul></div>` : '');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Launch check: ${esc(run.name)}</title>
<style>
:root{--ink:#1c2421;--soft:#5b6762;--line:#d9dfdb;--bg:#f6f8f6;--ok:#12613c;--bad:#a32a1c;--hold:#7a5200}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:40px 20px 64px}h1{font-size:1.9rem;line-height:1.2;margin:0 0 4px;overflow-wrap:anywhere}h2{font-size:1.25rem;margin:40px 0 12px}h3{font-size:1rem;margin:20px 0 8px}
.meta,small{color:var(--soft)}.verdict{margin:24px 0;padding:20px 24px;background:#fff;border:2px solid var(--c);border-radius:8px}.verdict strong{display:block;font-size:1.45rem;color:var(--c);line-height:1.3}
.pass{--c:var(--ok)}.fail{--c:var(--bad)}.partial,.unchecked,.none{--c:var(--hold)}.seen{--c:var(--soft)}
ol.fix{padding-left:22px}ol.fix li{margin-bottom:14px}ol.fix p{margin:2px 0}
.check{background:#fff;border:1px solid var(--line);border-radius:6px;margin:6px 0}summary{cursor:pointer;padding:10px 14px;display:flex;gap:14px;align-items:baseline}summary:focus-visible{outline:3px solid #2a6fb0}
.tag{flex:0 0 92px;font-weight:600;font-size:.88rem;color:var(--c)}.t{min-width:0;overflow-wrap:anywhere}.t small{display:block}.proof{padding:0 14px 14px}
pre{margin:8px 0;padding:12px;background:#eef2ef;border-radius:4px;overflow:auto;max-height:360px;font-size:.8rem;white-space:pre-wrap;overflow-wrap:anywhere}figure{margin:8px 0}img{max-width:100%;max-height:600px;border:1px solid var(--line)}
.scope{margin-top:40px;padding-top:20px;border-top:2px solid var(--ink)}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:6px 12px 6px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere;vertical-align:top}
@media print{body{background:#fff}main{padding:0;max-width:none}.check,.verdict,li{break-inside:avoid}pre{max-height:none}}
</style></head><body><main>
<h1>Launch check: ${esc(run.name)}</h1><div class="meta">${day(run.startedAt)}, version ${esc(version(run))}${config.business ? `<br>Checked by ${esc(config.business)}${config.contact ? `, ${esc(config.contact)}` : ''}` : ''}</div>
<div class="verdict ${v.state}"><strong>${v.text}</strong>${v.pass} passed, ${v.fail} failed, ${v.unchecked} not checked</div>
${cmp ? `<h2>Since the last check on ${day(baseline.startedAt)}</h2>${cmpList('Fixed', cmp.fixed)}${cmpList('Still failing', cmp.still)}${cmpList('New problems', cmp.newProblems)}${cmpList('Failed before, not retested', cmp.notRetested)}${Object.entries(REVIEW_CHANGES).map(([k, t]) => cmpList(t, reviewCmp[k])).join('')}${[...Object.values(cmp), ...Object.values(reviewCmp)].every((x) => !x.length) ? '<p>No failures before, and none now.</p>' : ''}` : ''}
${fails.length ? `<h2>Fix these first</h2><ol class="fix">${fails.map((c) => `<li><strong>${esc(c.title)}</strong> <small>${esc(c.severity)} priority, ${esc(c.area)}</small>${c.note ? `<p>${esc(c.note)}</p>` : ''}${c.steps ? `<p><b>To repeat it:</b> ${esc(c.steps)}</p>` : ''}${c.fix ? `<p><b>Suggested fix:</b> ${esc(c.fix)}</p>` : ''}</li>`).join('')}</ol>` : ''}
<h2>Every check</h2><p class="meta">Open a check to see its proof.</p>${areas.map((a) => `<h3>${esc(a)}</h3>${run.checks.filter((c) => c.area === a).map(row).join('')}`).join('')}
${run.review ? `<h2>Code review</h2><p class="meta">${REVIEW_INTRO}</p>${sortReview(run.review).map(reviewRow).join('')}` : ''}
${s ? `<h2>What the app is made of</h2><p>Languages: ${esc(s.langs || 'none recognised')}</p>${s.projects.length ? `<table><tr><th>Folder</th><th>Built with</th><th>Part</th></tr>${s.projects.map((p) => `<tr><td>${esc(p.where)}</td><td>${esc(p.what)}</td><td>${esc(p.role)}</td></tr>`).join('')}</table>` : ''}` : ''}
<section class="scope"><h2 style="margin-top:0">What this report covers</h2>${g.promise ? `<p><b>Our guarantee:</b> ${esc(g.promise)}</p>` : ''}<p>${esc(g.limits)}</p></section>
</main></body></html>
`;
}

export function badge(run) {
  const label = `Launch check passed | ${run.checks.length} checks | ${day(run.startedAt)} | ${version(run)}`;
  const w = label.length * 7 + 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="28" role="img" aria-label="${esc(label)}"><rect width="${w}" height="28" rx="4" fill="#12613c"/><text x="12" y="19" fill="#fff" font-family="system-ui,sans-serif" font-size="13" textLength="${w - 24}">${esc(label)}</text></svg>\n`;
}

export function writeReport(run, opts = {}) {
  const files = { 'report.html': html(run, opts), 'report.md': markdown(run, opts) };
  // The badge is only for a clean result of a run that did more than read files. Remove an older one if this run no longer earns it.
  fs.rmSync(path.join(run.dir, 'badge.svg'), { force: true });
  if (verdict(run).state === 'pass' && !run.uncommittedChanges && run.checks.some((c) => c.area !== 'Source code')) files['badge.svg'] = badge(run);
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(run.dir, f), text);
  return Object.keys(files).map((f) => path.join(run.dir, f));
}
