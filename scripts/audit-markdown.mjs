// A fact as one Markdown page of the audit folder. No dependency but fact-proofs.js: tests/audit-markdown.test.mjs runs it.
import { primaryProof } from '../public/assets/js/fact-proofs.js';

export function factMarkdown(f) {
  const lines = [`# ${f.label}: ${f.title}`, '', `kind: ${f.display_kind || f.kind} · status: ${f.status} · chain: ${f.chain} · method: ${f.method} · model: ${f.ai_model || ''}`, '',
    '## Statement', '', f.statement_text || '', ''];
  // The proof the fact rests on, as its page shows it (fact-proofs.js): the export gave only the first proof, so a refuted proof read as
  // the fact's own while an accepted repair stood beside it (fact 1035 of the Hindman project, 8 December 2026 audit).
  const currentReviews = (f.reviews || []).filter((v) => v.revision_no === f.current_revision);
  const proofs = (f.proofs || []).filter((p) => p.revision_no === f.current_revision);
  const firstDisputed = currentReviews.some((v) => v.verdict !== 'correct');
  const main = primaryProof(proofs, f.repairs, firstDisputed);
  const tally = (p) => (p.reviews || []).map((v) => `${v.verdict} by ${v.ai_model || v.reviewer_name}`).join(', ') || 'no review';
  if (main) lines.push(`## Proof (proof ${main.id}, ${main.state}: the one the fact rests on; ${tally(main)})`, '', main.body_text || '', '');
  if (f.proof_text) lines.push(main ? '## First proof (disputed, replaced by the proof above)' : firstDisputed ? '## Proof (disputed)' : '## Proof', '', f.proof_text, '');
  for (const p of proofs.filter((x) => x !== main)) lines.push(`## Other proof ${p.id} (${p.state}; ${tally(p)})`, '', p.body_text || '', '');
  const own = Object.entries(f.glossary || {});
  if (own.length) lines.push('## Notation in this fact', '', ...own.map(([k, v]) => `- ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`), '');
  if (f.deps?.length) lines.push('## Depends on', '', ...f.deps.map((d) => `- ${d.label}: ${d.title}`), '');
  if (f.sources?.length) lines.push('## Sources', '', ...f.sources.map((s) => `- ${s.label || s.type}${s.page ? `, p. ${s.page}` : ''} (${s.covers})${s.quote ? `: "${s.quote}"` : ''}`), '');
  const reviews = (f.reviews || []).filter((v) => v.revision_no === f.current_revision);
  if (reviews.length) lines.push('## Reviews', '', ...reviews.map((v) => `- ${v.verdict}${v.statement_verdict && v.verdict !== 'correct' ? ` (result: ${v.statement_verdict})` : ''} by ${v.reviewer_name}${v.ai_model ? ` (${v.ai_model})` : ''}${v.body_text ? `: ${v.body_text}` : ''}`), '');
  return lines.join('\n');
}
