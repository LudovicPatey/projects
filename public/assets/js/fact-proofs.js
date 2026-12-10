// How a review judges a fact: the result and its proof are separate questions. No dependency, unit tested.

/** What a reviewer said, as one short label. A correct proof proves the result. */
export function stance(v) {
  if (!v) return null;
  const s = v.statement_verdict ?? (v.verdict === 'correct' ? 'true' : null);
  if (v.verdict === 'correct') return { key: 'endorsed', label: 'Correct', cls: 'green' };
  if (s === 'true') return { key: 'result_only', label: v.verdict === 'gap' ? 'Result true, proof has a gap' : 'Result true, proof wrong', cls: 'amber' };
  if (s === 'false' || (s === null && v.verdict === 'incorrect')) return { key: 'denied', label: s === 'false' ? 'Result false' : 'Incorrect', cls: 'red' };
  return { key: 'gap', label: v.verdict === 'gap' ? 'Gap' : 'Proof wrong', cls: 'amber' };
}

/**
 * Whether a review of the fact's own proof still disputes it: one that found a flaw, unless a review made with the fact's paper
 * replaced it (`replaced_by_paper`, src/ProofRepair.php). Fact 1411 showed "Disputed" over a proof the review with the paper accepted.
 */
export function proofDisputed(reviews) {
  return (reviews || []).some((v) => v.verdict !== 'correct' && !v.replaced_by_paper);
}

export const PROOF_STATE = {
  accepted: { label: 'Accepted', cls: 'green' },
  flawed: { label: 'Disputed', cls: 'amber' },
  unchecked: { label: 'Not checked yet', cls: '' },
};

/**
 * The proof a reader should see first. While the fact's first proof stands, it is that one (null). Once a review disputed it and
 * another proof is accepted, that proof comes first: the one the latest agreed repair wrote, or else the first accepted one. The
 * disputed proof and how the repair went are history, folded under it. `repairs` are newest first (src/ProofRepair.php).
 */
export function primaryProof(proofs, repairs, firstDisputed) {
  if (!firstDisputed) return null;
  const accepted = (proofs || []).filter((p) => p.state === 'accepted');
  if (!accepted.length) return null;
  for (const r of repairs || []) {
    const p = r.state === 'proof' && accepted.find((x) => x.id === r.proof_id);
    if (p) return p;
  }
  return accepted[0];
}

/** Who wrote a proof or a review: the AI model, or the member. */
const who = (kind, model, name) => (kind !== 'human' && model ? model : name) || 'a member';

/** One line under the proof shown first: why it is that one, who wrote it and who checked it. */
export function primaryNote(p, repaired) {
  const by = who(p.author_kind, p.ai_model, p.author_name);
  const checkers = [...new Set((p.reviews || []).filter((v) => v.verdict === 'correct').map((v) => who(v.reviewer_kind, v.ai_model, v.reviewer_name)))];
  const checked = checkers.length ? `, and ${checkers.join(' and ')} checked it correct` : '';
  return (repaired ? `A review found a flaw in the first proof. ${by} wrote this proof to repair it${checked}.` : `The first proof is disputed. ${by} proposed this one${checked}.`)
    + ' The first proof and the repair are kept below, folded.';
}

/** The verdicts on another proof, counted for its card. */
export function proofTally(p) {
  const c = { correct: 0, gap: 0, incorrect: 0 };
  for (const v of p?.reviews || []) c[v.verdict] = (c[v.verdict] || 0) + 1;
  return c;
}

/** The review body sent for "I believe the result, but not this proof". */
export const resultOnlyBody = (verdict, reason) => ({ verdict: verdict === 'gap' ? 'gap' : 'incorrect', statement: 'true', body_text: String(reason || '').trim() });
