// How a repair of a proof reads on the fact page (src/ProofRepair.php): where it stands, then each step as one line, its reasons on
// demand. Without dependency, so that it can be tested.

/** Where a repair stands: what it waits for, or how it ended, and who decides next. */
export const REPAIR_STATE = {
  repair: { icon: 'clock', tone: 'ai', head: 'Waits for a repair', text: 'An AI of another company than the reviewer repairs the proof, says why the review is wrong, or that the gap cannot be fixed.' },
  check: { icon: 'clock', tone: 'ai', head: 'Waits for a check', text: 'An AI of the reviewer’s side checks the repair. If it still finds a flaw, another round starts.' },
  proof: { icon: 'check-circle', tone: 'good', head: 'Both AIs agree on a proof', text: 'The reviewer’s side accepts it. A person still checks the fact before an answer can rest on it.' },
  gap: { icon: 'x', tone: 'warn', head: 'Both AIs see a gap neither can fix', text: 'Left to people: the review and the repairer’s reasons say what is missing.' },
  disagree: { icon: 'users', tone: 'bad', head: 'No agreement: left to people', text: 'The rounds ran out with both sides holding their view. Their arguments are below.' },
  refuted: { icon: 'x', tone: 'bad', head: 'Both AIs agree the statement is false', text: 'The counterexample is now a fact of its own, with the reviewer’s side’s check as its review. People decide what becomes of this fact: retract it, or correct its statement.' },
  closed: { icon: 'archive', tone: 'muted', head: 'Closed', text: 'The fact changed since: this repair no longer applies.' },
};

const VERDICT = { correct: 'found it correct', gap: 'found a gap', incorrect: 'found an error' };

/** One step: who, what they said, and the proof it produced. */
export function repairStep(s, proofNumber = () => null) {
  const who = s.model || s.person || 'A member';
  if (s.step === 'note') return { icon: 'restore', tone: 'muted', who: 'The platform', what: { reopened_with_paper: 'Reopened the repair, with the paper', reopened_paper_missing: 'Reopened the repair: the paper was missing', replaced_by_paper_review: 'Closed the repair: the fact was reviewed again with its paper' }[s.outcome] || 'Note', text: s.text || '' };
  if (s.step === 'review') return { icon: s.verdict === 'incorrect' ? 'x' : 'help', tone: 'warn', who, what: `Reviewed the proof and ${VERDICT[s.verdict] || 'found a flaw'}`, text: s.text || '' };
  if (s.step === 'repair') {
    if (s.outcome === 'repaired') { const n = proofNumber(s.proof_id); return { icon: 'edit', tone: 'ai', who, what: `Repaired it${n ? `: ${typeof n === 'number' ? `proof ${n}` : n}` : ''}`, text: s.text || '', proof: s.proof_id || null }; }
    if (s.outcome === 'review_wrong') return { icon: 'comment', tone: 'ai', who, what: 'Answered that the review is wrong', text: s.text || '' };
    if (s.outcome === 'false_statement') return { icon: 'x', tone: 'warn', who, what: `Found a counterexample: ${s.counterexample?.title || 'the statement is false'}`, text: s.text || '' };
    return { icon: 'x', tone: 'warn', who, what: 'Could not fix it', text: s.text || '' };
  }
  return { icon: s.verdict === 'correct' ? 'check' : 'x', tone: s.verdict === 'correct' ? 'good' : 'warn', who, what: `Checked it and ${VERDICT[s.verdict] || 'answered'}`, text: s.text || '' };
}

/** The whole repair as the page shows it. `proofNumber(id)` gives the number of a proof among the fact's proofs, or words naming it. */
export function repairView(r, proofNumber) {
  let st = REPAIR_STATE[r?.state];
  if (!st) return null;
  // Closed because the review it answered, made without the fact's paper, was replaced by a review with the paper (fact 1411).
  if (r.state === 'closed' && r.steps?.at(-1)?.outcome === 'replaced_by_paper_review') {
    st = { ...st, head: 'Closed: reviewed again with the paper', text: 'The review this repair answered was made without the paper the fact was taken from. The review with the paper now counts, and these steps are kept for the record.' };
  }
  const open = r.state === 'repair' || r.state === 'check';
  return { ...st, open, round: open ? `Round ${r.round} of ${r.rounds}` : `${r.round} round${r.round === 1 ? '' : 's'}`, asked: r.asked_by ? `Asked by ${r.asked_by}` : null,
    counterexample: r.counterexample || null,
    steps: (r.steps || []).map((s) => repairStep(s, proofNumber)) };
}

/** What a member may do with the facts a proof search submitted to repair this one: nothing settled it, so say what is missing. */
export function repairNote(repairs) {
  const checked = (repairs || []).some((x) => ['human_checked', 'ai_checked', 'double_checked', 'accepted'].includes(x.status) && !['broken', 'unproved'].includes(x.chain));
  return `${checked ? 'An independent check accepted a repair: use that one.' : 'No independent check accepted a repair yet.'} This fact stays as it is until a member retracts it.`;
}

/** Where a correction of the statement stands (src/StatementFix.php). */
export const CORRECTION_STATE = {
  revise: { icon: 'clock', tone: 'ai', head: 'Waits for proposals', text: 'An AI checks the request against the source and proposes corrected statements, each with a proof, or says the statement is right as it is. Nothing changes yet.' },
  verify: { icon: 'clock', tone: 'ai', head: 'Waits for a check', text: 'An AI of another company checks each proposal against the request, the source and its proof. Nothing changes yet.' },
  decide: { icon: 'users', tone: 'warn', head: 'Waits for a member', text: 'Both AIs accept the statements below. Tick one or several to replace this fact: each becomes a new fact, this one is retracted as superseded, and the facts that relied on it are checked again. A proposal that only rewords this fact is a new proof of it: Same statement: add as a proof keeps the statement.' },
  applied: { icon: 'check-circle', tone: 'good', head: 'Superseded', text: 'Corrected statements replace this fact as new facts; this one is retracted and kept for the record. The facts that relied on it are checked again.' },
  kept: { icon: 'check', tone: 'warn', head: 'Both AIs find the statement right as it is', text: 'Left to the member who asked: the reasons are below.' },
  gap: { icon: 'x', tone: 'warn', head: 'No correct statement found', text: 'The AI could not write a correct statement from the source: left to people.' },
  disagree: { icon: 'users', tone: 'bad', head: 'No agreement: left to people', text: 'The rounds ran out with no proposal both AIs accept. Their arguments and the last proposals are below.' },
  undone: { icon: 'restore', tone: 'muted', head: 'Undone', text: 'A member undid the correction: the new facts were retracted and this one is back.' },
  closed: { icon: 'archive', tone: 'muted', head: 'Closed', text: 'The fact changed since: this correction no longer applies.' },
};

/** A variant a member asked for in an @AI instruction (src/Instructions.php): the new facts join this one, which stays. */
const VARIANT_STATE = {
  verify: { text: 'An AI of another company checks each variant and its proof. Nothing is added yet.' },
  decide: { text: 'Both AIs accept the variants below. Tick one or several to add: each becomes a new fact beside this one, marked as its variant. This fact stays as it is.' },
  applied: { head: 'Variants added', text: 'The chosen variants are new facts, marked as variants of this one, which stays as it is.' },
  disagree: { text: 'The rounds ran out with no variant both AIs accept. Their arguments and the last variants are below.' },
  undone: { text: 'A member undid it: the variants were retracted.' },
};

/** One step of a correction or a variant: the request, the proposals, the checks, the decision, or the undo. */
export function correctionStep(s, variant = false) {
  const who = s.model || s.person || 'A member';
  const noun = variant ? 'variant' : 'corrected statement';
  if (s.step === 'request' && s.outcome === 'after_gap') return { icon: 'comment', tone: 'warn', who: 'The platform', what: 'Asked for natural corrections: no AI could fix the proof', text: s.text || '' };
  if (s.step === 'request') return { icon: 'comment', tone: 'warn', who, what: variant ? 'Asked for a variant' : 'Asked for a correction', text: s.text || '' };
  if (s.step === 'revise') return { icon: 'edit', tone: 'ai', who, what: { corrected: `Proposed ${s.count || ''} ${noun}${s.count === 1 ? '' : 's'}`.replace('  ', ' '), keep: 'Answered that the statement is right as it is', impossible: variant ? 'Found no variant it could prove' : 'Found no correct statement' }[s.outcome] || 'Answered', text: s.text || '' };
  if (s.step === 'decide' && s.auto) return { icon: 'check-circle', tone: 'good', who, what: `Applied every accepted statement: ${s.auto} fact${s.auto === 1 ? '' : 's'} waited for this one`, text: s.text || '' };
  if (s.step === 'decide') return { icon: 'check-circle', tone: 'good', who, what: variant ? 'Chose the variants to add' : 'Chose the statements that replace this fact', text: s.text || '' };
  if (s.step === 'note' && s.outcome === 'same_statement') return { icon: 'check-circle', tone: 'good', who: s.person || 'The platform', what: s.person ? 'Kept the statement and added a proposal\'s proof as another proof' : 'Added an accepted proof as another proof of this fact', text: s.text || '' };
  if (s.step === 'undo') return { icon: 'restore', tone: 'muted', who, what: variant ? 'Undid the variants' : 'Undid the correction', text: s.text || '' };
  const ok = (s.verdicts || []).filter((v) => v.verdict === 'correct').length;
  return { icon: ok ? 'check' : 'x', tone: ok ? 'good' : 'warn', who, what: s.verdicts?.length > 1 || s.verdicts?.[0]?.proposal != null ? `Checked the proposals: ${ok} of ${(s.verdicts || []).length} accepted` : `Checked it and ${VERDICT[s.verdicts?.[0]?.verdict] || 'answered'}`, text: s.text || '' };
}

const PROPOSAL_VERDICT = { correct: ['Accepted', 'good'], gap: ['Gap in its proof', 'warn'], incorrect: ['Rejected', 'bad'] };

export function correctionView(c) {
  // A variant a member asked for, or natural corrections that came after a gap the repair then fixed: they join the fact, which stays.
  const variant = c?.mode === 'variant' || !!c?.beside;
  const afterFix = c?.mode === 'gap' && variant;
  const st = CORRECTION_STATE[c?.state] && { ...CORRECTION_STATE[c.state], ...(variant ? VARIANT_STATE[c.state] : {}) };
  if (!st) return null;
  // A proposal that restated the fact as it is joined it as another proof (src/StatementFix.php): no choice is left about it.
  const asProof = (c.proposals || []).some((x) => x.as_proof);
  if (c.state === 'kept' && asProof) Object.assign(st, { icon: 'check-circle', tone: 'good', head: 'The statement stands, with a new proof', text: 'The accepted proposal stated this fact as it is: its proof is added to the fact as another proof, with the check as its review.' });
  else if (c.state === 'kept' && c.mode === 'gap') st.text = 'Left to people: the reasons are below.';
  const open = c.state === 'revise' || c.state === 'verify';
  const showProposals = ['verify', 'decide', 'disagree'].includes(c.state) || (c.state === 'kept' && asProof);
  // The facts that rely on this one wait for it: once both AIs accept a statement, the platform applies it (StatementFix::autoDecide).
  const unblocks = c.unblocks || 0;
  const waits = unblocks ? { label: `${unblocks} fact${unblocks === 1 ? '' : 's'} wait${unblocks === 1 ? 's' : ''} for it`,
    hint: `${unblocks} fact${unblocks === 1 ? '' : 's'} rel${unblocks === 1 ? 'ies' : 'y'} on this one, directly or through others. Once both AIs accept a corrected statement, it replaces this fact without waiting for a member, and those facts are checked again against it. A member can undo it.` } : null;
  if (waits && open) st.text += ` Since ${waits.label.replace(/ for it$/, ' for this one')}, the statements both AIs accept will replace it without waiting for a member.`;
  return { ...st, open, waits, waitsForMember: c.state === 'decide', round: open || c.state === 'decide' ? `Round ${c.round} of ${c.rounds}` : `${c.round} round${c.round === 1 ? '' : 's'}`, asked: c.asked_by ? `Asked by ${c.asked_by}` : null,
    proposals: showProposals ? (c.proposals || []).map((x, i) => ({ index: i, title: x.title || '', statement: x.statement, fromSource: !!x.from_source, why: x.why || '', check: x.check || '', checkedBy: x.checked_by || null,
      verdict: x.verdict ? { label: PROPOSAL_VERDICT[x.verdict][0], tone: PROPOSAL_VERDICT[x.verdict][1] } : null, accepted: x.verdict === 'correct' && !x.as_proof, asProof: !!x.as_proof })) : [],
    // A proposal that only rewords the fact is a new proof of it, not a correction: a member may say so (src/StatementFix.php asProof).
    sameAsFact: c.state === 'decide' && !variant ? { label: 'Same statement: add as a proof', hint: 'This proposal states the fact as it is, only reworded: its proof is added to the fact as another proof, with the check as its review. The statement and the facts that rely on it stay as they are. The other proposals still wait for your choice.' } : null,
    applied: c.state === 'applied', steps: (c.steps || []).map((x) => correctionStep(x, variant)), variant,
    title: afterFix ? 'Variants proposed while the proof was disputed' : variant ? 'Variant of the statement' : c.mode === 'gap' ? 'Natural corrections of the statement, after the repair' : 'Correction of the statement',
    reason: afterFix ? 'An AI proposed these statements when no AI could fix the proof. The proof was fixed since, so this fact stands: a chosen statement is added beside it, it does not replace it.'
      : c.mode === 'gap' ? 'No AI could fix the proof, so an AI proposes statements it can prove: the missing hypothesis, a weaker conclusion, a narrower range. Another company’s AI checks them, and a member chooses. Nothing changes before.' : null,
    decide: variant ? { label: 'Add as variants', several: (n) => n > 1 ? `Add these ${n} variants` : 'Add this variant', hint: 'Each chosen variant becomes a new fact with its proof, marked as a variant of this one. This fact stays as it is. You can undo it.' }
      : { label: 'Replace this fact', several: (n) => n > 1 ? `Replace this fact by these ${n} statements` : 'Replace this fact by this statement', hint: 'Each chosen statement becomes a new fact with its proof; this fact is retracted as superseded, and the facts that relied on it are checked again by AIs. You can undo it.' } };
}

/** Where the check of a fact that relied on a superseded one stands (src/Relink.php). */
export const RELINK_STATE = {
  relink: { icon: 'clock', tone: 'ai', head: 'Waits for an AI', text: 'An AI reads this proof with the corrected statements: does it still work with one of them, or did it need the old one?' },
  relcheck: { icon: 'clock', tone: 'ai', head: 'Waits for a check', text: 'An AI of another company checks that answer.' },
  relinked: { icon: 'check-circle', tone: 'good', head: 'Relies on the corrected statement', text: 'Both AIs agree the proof works with it: a new revision relies on it, its text unchanged. Reviews start again.' },
  needs_old: { icon: 'x', tone: 'warn', head: 'Needed the old statement', text: 'Both AIs agree the proof used what only the wrong statement gave: a review records the gap, and a repair of the proof starts.' },
  disagree: { icon: 'users', tone: 'bad', head: 'No agreement: left to people', text: 'The two AIs disagree on whether the proof still works.' },
  closed: { icon: 'archive', tone: 'muted', head: 'Closed', text: 'The correction was undone, or this fact changed since.' },
};

export function relinkView(r) {
  const st = RELINK_STATE[r?.state];
  if (!st) return null;
  return { ...st, superseded: r.superseded, steps: (r.steps || []).map((s) => (s.step === 'relink'
    ? { icon: 'edit', tone: 'ai', who: s.model, what: s.outcome === 'use' ? 'Found the proof works with a corrected statement' : 'Found the proof needed the old statement', text: s.text || '' }
    : { icon: s.verdict === 'correct' ? 'check' : 'x', tone: s.verdict === 'correct' ? 'good' : 'warn', who: s.model, what: s.verdict === 'correct' ? 'Checked it and agreed' : 'Checked it and disagreed', text: s.text || '' })) };
}
