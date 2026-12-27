// Well-known key formats. Values are only ever matched, never printed.
export const SECRET_PATTERNS = [
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/g],
  ['Stripe live key', /\b[sr]k_live_[A-Za-z0-9]{16,}\b/g],
  ['Stripe webhook secret', /\bwhsec_[A-Za-z0-9+/=]{24,}/g],
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{24,}/g],
  ['OpenAI key', /\bsk-proj-[A-Za-z0-9_-]{24,}/g],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{16,}/g],
  ['SendGrid key', /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g],
  ['Private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\s*[A-Za-z0-9+/=]{20,}[\s\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY-----|$)/g],
];

export function redact(text) {
  let out = String(text);
  for (const [name, re] of SECRET_PATTERNS) out = out.replace(re, `[${name} hidden]`);
  return out;
}
