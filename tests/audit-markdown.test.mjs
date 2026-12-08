// The audit folder's page of a fact gave only its first proof. For fact 1035 of the Hindman project, a review had refuted that proof
// and two repairs were accepted: the semantic audit of 8 December 2026 read the refuted proof as the fact's own. The page now shows the
// proof the fact rests on, as the fact page does, then the disputed first proof and the others.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { factMarkdown } from '../scripts/audit-markdown.mjs';

const base = { id: 1035, label: 'lem:towsner-2-6', title: 'Towsner Lemma 2.6', kind: 'lemma', status: 'ai_checked', chain: 'unchecked', method: 'extracted',
  current_revision: 1, statement_text: 'In $\\mathsf{ACA}_0$, ...', proof_text: 'Then T_n and the union give case (2).' };

test('a fact whose first proof was refuted shows the accepted repair first, and the first proof as disputed', () => {
  const md = factMarkdown({ ...base,
    reviews: [{ revision_no: 1, verdict: 'incorrect', reviewer_name: 'r', ai_model: 'gpt-6.1-sol', body_text: 'Counterexample.' }],
    proofs: [{ id: 121, revision_no: 1, state: 'accepted', body_text: 'Repair A.', reviews: [{ verdict: 'correct', ai_model: 'gpt-6.1-sol' }] },
      { id: 123, revision_no: 1, state: 'accepted', body_text: 'Repair B.', reviews: [{ verdict: 'correct', ai_model: 'gpt-6.1-sol' }] }],
    repairs: [{ state: 'proof', proof_id: 123 }, { state: 'proof', proof_id: 121 }] });
  const at = (s) => md.indexOf(s);
  assert.ok(at('## Proof (proof 123, accepted: the one the fact rests on; correct by gpt-6.1-sol)') > 0, md);
  assert.ok(at('## First proof (disputed, replaced by the proof above)') > at('Repair B.'));
  assert.ok(at('## Other proof 121 (accepted; correct by gpt-6.1-sol)') > at('## First proof'));
});

test('a proof nobody disputed is the proof, and a disputed one without a repair says so', () => {
  assert.match(factMarkdown({ ...base, reviews: [], proofs: [], repairs: [] }), /## Proof\n\nThen T_n/);
  assert.match(factMarkdown({ ...base, reviews: [{ revision_no: 1, verdict: 'gap' }], proofs: [], repairs: [] }), /## Proof \(disputed\)\n/);
});
