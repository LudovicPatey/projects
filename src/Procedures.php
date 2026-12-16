<?php
declare(strict_types=1);

namespace App;

use App\Controllers\AiTaskController;
use App\Controllers\ConsolidationController;
use App\Controllers\FactController;
use App\Controllers\NotationController;

/**
 * AI procedures defined by the platform. A procedure is only reasoning: instructions, the JSON schema of the answer,
 * and how the platform applies that answer. An AI client that sends the "procedures" feature receives the recipe with
 * each task, runs it with the model its user chose, and returns the answer to POST /api/ai/tasks/{id}/answer.
 * Adding a procedure here needs no new client, unless it needs a capability that clients do not have yet.
 */
final class Procedures
{
    /** What a client may be asked to do besides reasoning. A client refuses any other. */
    public const CAPABILITIES = ['web_search', 'document'];

    /** @return array<string, array{label: string, description: string, tier: string, capabilities: list<string>}> */
    private static function defs(): array
    {
        return [
            'ask' => ['label' => 'Answer @AI', 'description' => 'Answer a question asked to the AI in a conversation. In a comment, @AI is an instruction (Follow @AI instructions).', 'tier' => 'fast', 'capabilities' => ['document']],
            'instruct' => ['label' => 'Follow @AI instructions', 'description' => 'When a member writes @AI in a comment, read the instruction, reply in the thread with what was understood, and start what it asks among the actions possible on what the comment is on: a variant, a correction or a repair of a fact; a strategy, sub-questions or a search toward a question; a new extraction of a file; a change of a notation entry. Each goes through its own checks: another company\'s AI, and a member for any new result.', 'tier' => 'strong', 'capabilities' => ['document']],
            'notation' => ['label' => 'Project notation', 'description' => 'Propose a common notation for the project, and write facts again in it, when a member asks.', 'tier' => 'strong', 'capabilities' => []],
            'consolidate' => ['label' => 'Consolidate the facts', 'description' => 'After extractions, read the whole facts database and propose merges of duplicates, links across sources, open questions, subject tags, the cited results behind the outside references of proofs, and the project\'s notation.', 'tier' => 'strong', 'capabilities' => []],
            'rewrite_check' => ['label' => 'Check rewrites', 'description' => 'Compare each fact an AI rewrote in the project notation with its original, and say whether it states exactly the same. A rewrite found unfaithful is not shown. People can overrule the verdict.', 'tier' => 'strong', 'capabilities' => []],
            'proof_review' => ['label' => 'Review proofs', 'description' => 'Referee the proofs nobody reviewed yet, a few at a time, as an independent reader: correct, a gap, or an error. Each review is shown with its model, like any AI review, and people can review the fact too. A fact taken from a paper is reviewed with the paper, whose definitions and earlier results its proof may use; one found flawed without its paper is reviewed again with it, and that review replaces the earlier one. A client that can use another company\'s AI reviews with it: its check is the more independent.', 'tier' => 'strong', 'capabilities' => ['document'], 'independent' => true],
            'proof_repair' => ['label' => 'Repair proofs', 'description' => 'When an AI review finds a gap or an error, an AI of another company repairs the proof, says why the review is wrong, or that the gap cannot be fixed. A fact taken from a paper is repaired with the paper, whose claims and definitions may fill the gap. A repaired proof is added as another proof: the reviewed text never changes.', 'tier' => 'strong', 'capabilities' => ['document'], 'independent' => true],
            'repair_check' => ['label' => 'Check repairs', 'description' => 'An AI of the reviewer\'s side checks a repaired proof, or the answer that the review was wrong, with the paper when the fact comes from one. Rounds go on until both sides agree on a proof or on a gap, or ' . ProofRepair::ROUNDS . ' rounds have passed: then people decide, with both sides\' arguments.', 'tier' => 'strong', 'capabilities' => ['document'], 'independent' => true],
            'statement_fix' => ['label' => 'Correct statements', 'description' => 'When a member says a statement is wrong (its base system, a hypothesis, a quantifier), an AI proposes up to ' . StatementFix::PROPOSALS . ' corrected statements, each with a proof, checking the source, or says the statement is right as it is. Nothing changes until another company\'s AI accepts a proposal and a member chooses.', 'tier' => 'strong', 'capabilities' => ['document'], 'independent' => true],
            'fix_check' => ['label' => 'Check corrections', 'description' => 'An AI of another company checks each proposed statement against the request, the source and its proof. A member then chooses which accepted statements replace the fact, as new facts; the old one is retracted as superseded.', 'tier' => 'strong', 'capabilities' => ['document'], 'independent' => true],
            'relink' => ['label' => 'Check facts after a correction', 'description' => 'When a fact is superseded by corrected statements, an AI reads each fact that relied on it: does its proof work with a corrected statement, or did it need the old one?', 'tier' => 'strong', 'capabilities' => [], 'independent' => true],
            'relink_check' => ['label' => 'Check those answers', 'description' => 'An AI of another company checks each answer. Agreed, the fact relies on the corrected statement, its text unchanged; or a review records the gap, which starts a repair of its proof.', 'tier' => 'strong', 'capabilities' => [], 'independent' => true],
            'second_reading' => ['label' => 'Second reading', 'description' => 'Read again the consolidation\'s proposals it was not sure enough to apply, and apply or drop each one, so that people decide only what needs them. Everything can be undone.', 'tier' => 'strong', 'capabilities' => []],
            'source_check' => ['label' => 'Check a cited result', 'description' => 'Read the source of a result cited without proof, and say whether it states the result as written. People still accept it.', 'tier' => 'strong', 'capabilities' => ['document', 'web_search']],
        ];
    }

    private const INSTRUCTIONS = [
        'ask' => <<<'TXT'
TASK: answer the last message of the "thread" in task.json, which asks for the opinion of the AI.
Be precise and concise, separate what is proved from what is your opinion, and state your uncertainty.
"facts" gives the start of each fact's statement, and "cited_facts" the whole statement and proof of the facts the question cites.
You may cite project objects as @{fact:ID}, @{question:ID} or @{bib:ID}, using only ids listed in task.json.
Put the full answer in "reply" and one sentence in "summary".
TXT,
        'instruct' => <<<'TXT'
TASK: a member wrote a comment addressed to the AI: it is the last comment of the "thread" in task.json ("quote" is the passage it
points at, if any). "commented_on" says what the comment is on: a fact, a question ("oquestion"), a strategy, a file ("document"), a
reference ("bib"), a notation entry or a conversation. task.json describes that object and what surrounds it: for a fact its statement,
proof, definitions, sources, "dependencies" and "used_by"; for a question its statement, sub-questions, strategies, proposed answers and
the project's "facts"; and so on.
Read the instruction, and turn it into actions from "actions_allowed", and only those: they are the actions possible on this object,
each with what it does. You cannot change anything yourself: every action goes through its own checks. Put in "actions" one entry per
action, at most 4, with "action" (its name), "text" and "items":
- "text" carries what the action needs in words: the member's request for a correction, the objection for a repair, what to try or
  look for in a search, what an extraction should attend to. "" when it needs nothing.
- "items" carries what you write for the action, when it asks for it: variants of a fact (a "title", a "statement" in the style of the
  fact, LaTeX in $...$ with its base system first, a complete "proof" a referee would accept using only the fact, its dependencies and
  standard results, and "why": what differs), strategies or sub-questions of a question ("title" and "statement"; "proof" is ""), a
  changed notation entry ("title" is the symbol in LaTeX without dollars, "statement" its meaning, "why" the reason). At most 3. Never
  propose a variant you cannot prove: say so in "reply" instead. "items" is [] for every other action.
In "reply", address the member in a few sentences: what you understood, and what you start. The platform adds a line per action with
what became of it. When the instruction is unclear, ambiguous, or asks for something outside "actions_allowed" (deleting or editing the
object directly, changing other objects), start nothing: say in "reply" what you understood and what the member could write instead. A
question with no action is answered in "reply", precisely, separating what is proved from your opinion. "summary" is one sentence.
TXT,
        'notation_propose' => <<<'TXT'
TASK: review the notation of the whole project, and help the team agree on it. Each fact defines its own symbols:
"local_notation" in task.json lists every symbol that facts define for themselves, with the facts that give it each meaning.
Suggest making a symbol global when several facts define it with the same meaning, or when it is a standard notion of the field,
and list the ids of the facts that define it in "facts". Different wordings of one notion, such as "the group is abelian" and "any two elements commute", are one meaning, not a clash. When facts give one symbol mathematically different meanings, propose one global meaning and say
in "note" which facts must use another symbol. Never propose a mere combination of symbols the project already agreed on, such as
$M_n(K)^\times$ once $M_n(K)$ and $R^\times$ are agreed: the facts write that expression. "fact_texts" in task.json lists the facts, with their statement,
the meaning their "glossary" gives to symbols, and their "source". Papers often use the same symbol for different things, for example $\mathbb N$
with or without 0, or different symbols for the same notion. Find the symbols whose meaning differs between sources,
or that matter to the project, and propose one entry for each: "symbol" in LaTeX without dollars, "meaning" as a precise definition with $...$,
"note" saying how the sources differ and naming them (or null), "variants" listing the other meanings or spellings found, each with "where",
and "definition_fact_id", the id of a fact that defines it, or null. "params" lists the objects the symbol is written with, each with its "name" as the symbol writes it and its "type", for
example [{"name": "Y", "type": "infinite block sequences"}, {"name": "X", "type": "infinite block sequences"}] for "Y \leq X": the entry
applies to these objects only, and the same symbol between other objects keeps its own meaning. An empty list for a symbol without
parameters, such as \mathbb{N}. When two meanings both matter, give them two different symbols, for example
\mathbb{N} including 0 and \mathbb{N}^+ without 0. Prefer the most common convention of the literature.
Aim for a short list, a few dozen entries at most: the notions that several facts or sources share and that readers could confuse.
Do not propose notation that is standard in the field and that every reader knows, nor the machinery of one paper's proofs, nor names of
variables. A notation local to one argument, such as $f^{(k)}$ for an iterate defined in one proof, stays defined within its fact.
One notion written in several ways, such as FS(X), FS(H) and \mathrm{FS}(S), is one entry: list the other spellings in "variants", and
use "relation": "clash" when one of them means something else, for example when it includes 0.
Some notions are defined differently in different settings but are one general notion: compactness for metric spaces and for topological
spaces, or a module over a field (a vector space) and over a ring. Propose its general definition, for an arbitrary structure, and list each
setting in "variants" with "relation": "instance".
Use "relation": "clash" only for a variant that gives the symbol a genuinely different meaning.
Some terms are parametric: unambiguous once their setting is known, but with a different meaning in each setting. "regular" differs for a
topological space, a ring and a graph; "dual" differs for a vector space and for a polytope.
Give each setting its own entry, with the setting in parentheses in the "symbol" itself, for example "regular (graph)" and "regular (ring)",
or "dual (polytope)". Keep a plain "regular" entry only for a general definition, valid in every setting. Explain the abbreviation
of the setting in "meaning". "notation" lists the entries already
proposed or agreed, with the members' "comments" on each: do not propose those symbols again, but use the comments to see what the team prefers.
An entry of "notation" whose "params" have an empty "type" does not say what it applies to: propose it again with the same "symbol" and
"meaning", copied exactly, and its "params" with their types; this only fills the types in. Propose at most 30 entries. People decide which entries the project adopts.
TXT,
        'notation_rephrase' => <<<'TXT'
TASK: write the fact in "fact" in task.json again in the project's agreed notation, listed in "notation". "notation" gives in full the entries this text uses;
"other_notation" lists every other entry in short, its symbol, status and the start of its meaning: when the text writes one of those notions, use it.
Write the entire fact in English, whatever its source language, even when "notation" is empty or no symbol changes.
Translate the title, statement, every proof step, intuition, local glossary meanings, explanations and any doubt. Keep proper
names, identifiers, reference tokens, citations, symbols and LaTeX intact except for agreed notation changes. Translate prose
inside formulas too. Do not invent a proof or intuition when absent: return null. Translation counts as a change: set "unchanged"
to false even if only the language changed. The original remains available separately.
The fact comes from a source with its own conventions: its "glossary" and the quotations in "sources" tell what its symbols mean there.
For each symbol, decide what it means in this fact. Rewrite it when the agreed notation writes this notion with another symbol. When the
agreed notation gives that symbol another meaning, rename it, unless the fact's field writes it this way as a standard, such as $\varphi$ for
Euler's totient function while the project's $\varphi$ is a formula: then keep it, and define it in
"local_notation", which takes precedence over the project's meaning in this fact. A symbol whose meaning differs from the project's is never
left undefined. The members' "comments" on an entry explain its use: follow them. An entry with "status": "local" is not a project symbol:
unfold it, or define it within the statement, for example "where $f \star g$ denotes the convolution of $f$ and $g$".
An entry whose "variants" are instances is one general notion: a fact working in one of these settings keeps using it, without renaming it.
An entry applies only to the objects its "params" name, of the types given there (or, when no type is given, those its meaning describes).
The same symbol between objects of another type, such as $\leq$ between numbers or for another order, is another notion: leave it as the
fact writes it, since a relation overloaded by the type of its arguments is standard, and rename it only where a reader of this fact could
confuse the two meanings.
An entry whose name ends with a setting in parentheses, such as "regular (graph)", is the meaning of the term in that setting. Use the entry of
the fact's setting. Write the qualified name, or the bare term when the fact stays in that one setting, and then say in "local_notation" which
entry the bare term stands for, for example "regular" meaning "regular (graph)".
A notion the agreed symbols express directly is written with them, without a symbol of its own: the invertible $n\times n$ matrices over
$K$, written $GL(n, K)$ by a source, become $M_n(K)^\times$ once $M_n(K)$ and $R^\times$ are agreed.
The mathematical content must stay exactly the same: do not correct, strengthen or weaken anything, and do not add or
remove hypotheses or steps. The base theory or axioms belong to the statement: keep them exactly as the fact writes them (ZF is not ZFC; a weaker
system is not a stronger one), and add none when the fact has none.
If nothing has to change, set "unchanged" to true and copy the text. When you made a choice that the fact's
text does not settle, such as whether its FS includes 0, ask the members in "doubt": one question a person can answer by reading the
fact and its source; it is shown on the fact until a person checks the rewrite. Otherwise "doubt" is an empty string: not for remarks. The fact must be readable alone: in "local_notation", define every symbol
of the rewritten fact that is not a project symbol, including the local entries you defined. In "uses", list each symbol whose meaning matters:
"symbol" as the fact writes it, "meaning_here", and "project_symbol", the agreed symbol now used. Fill "proof" only if the fact has a proof.
TXT,
        'notation_rephrase_batch' => <<<'TXT'
TASK: "facts_to_rewrite" in task.json lists several facts to write again in the project's agreed notation, listed in "notation". "notation" gives in full the entries this text uses;
"other_notation" lists every other entry in short, its symbol, status and the start of its meaning: when the text writes one of those notions, use it.
Treat each one on its own, as the fact described below, with its own "glossary" and "sources". When a fact has an
"earlier_rewrite_problem", an earlier rewrite changed its meaning in that way: avoid it this time. Answer in "facts", one entry per fact,
with its "fact_id", in the same order. A fact you cannot rewrite faithfully: leave it out, rather than guess.
The rules for each fact follow.

TXT,
        'source_check' => <<<'TXT'
TASK: "fact" in task.json is a cited result: a statement that the project takes from another work, without its proof.
Check whether its source really states it. "fact.references" names the work it is cited from, and "fact.sources" quote where the project found it.
When the folder has the text of the source (document.txt or paper.pdf), read it. Otherwise use web search to find the work and the result in it.
Papers often cite a variant of what a work states, or what its proof gives: before answering "differs" or "not_found", look for the
closest result the work states (a stronger or more general one, the same under other names, a special case, a lemma or a step of a
proof) and try to prove the fact from it. If you can, answer "derived": in "stated", that result as the work states it, with its
hypotheses and base theory, in the notation of the fact, with $...$ for formulas, and in "stated_title" a short title of that
result (what it says, not what you derive from it); in "quote", its exact words in the work (a sentence
or two); in "bridge", a complete proof of the fact from it, relying only on it and standard facts, every step written out. A bridge
that needs more than "stated" is not one: then answer "differs" or "not_found" as below, and still give the closest result in "stated"
and "quote", with "bridge" an empty string. For any other verdict, "stated", "stated_title", "quote" and "bridge" are empty strings
unless you found such a closest result.
Answer in "verdict": "confirmed" if you read the work itself and it states this result, as written or in an equivalent form;
"secondhand" if it seems to state it but you read only what others say of the work (an abstract, a review, search results, another
paper's account), not the work itself; "differs" if it states something
different, for example with other hypotheses, a weaker conclusion or another setting; "not_found" if you read the work and the result is
not in it. Another base theory or set of axioms is "differs" (ZFC where the work says ZF, a stronger system where it says a weaker one), and so is one
the statement adds when the work states none; "unreadable" if you could not read the work at all: no text in the folder, and web search did not give you what
it states. In "where", give the theorem number and page when you found it, or an empty string. In "explanation", say what the
work states, quoting it briefly, and how it differs when it does. You do not judge whether the result is true, only what the work says. When your verdict rests on what you could not read or decide, say in
"doubt" what a person should check; otherwise an empty string.
TXT,
        'source_check_batch' => <<<'TXT'
TASK: "cited_results" in task.json lists results that the project takes from other works, without their proofs, found in the same source.
For each one, check whether the work it is cited from really states it. "references" names that work, and "sources" quote where the
project found the result. When the folder has the text of a source (document.txt or paper.pdf), read it. Otherwise use web search to
find each work and the result in it; several results often come from the same work, so read it once.
Papers often cite a variant of what a work states, or what its proof gives: before answering "differs" or "not_found", look for the
closest result the work states (a stronger or more general one, the same under other names, a special case, a lemma or a step of a
proof) and try to prove the result from it. If you can, answer "derived": in "stated", that result as the work states it, with its
hypotheses and base theory, in the notation of the result, with $...$ for formulas, and in "stated_title" a short title of that
result (what it says, not what you derive from it); in "quote", its exact words in the work (a sentence
or two); in "bridge", a complete proof of the result from it, relying only on it and standard facts, every step written out. A bridge
that needs more than "stated" is not one: then answer "differs" or "not_found" as below, and still give the closest result in "stated"
and "quote", with "bridge" an empty string. For any other verdict, "stated", "stated_title", "quote" and "bridge" are empty strings
unless you found such a closest result.
Answer in "checks", one entry per result, with its "fact_id". "verdict": "confirmed" if you read the work itself and it states this
result, as written or in an equivalent form; "secondhand" if it seems to state it but you read only what others say of the work (an
abstract, a review, search results, another paper's account), not the work itself; "differs" if it states something different, for example with other hypotheses, a weaker conclusion or another setting,
or another base theory or set of axioms (ZFC where the work says ZF, a stronger system where it says a weaker one, or one the work does not state);
"not_found" if you read the work and the result is not in it; "unreadable" if you could not read the work at all: no text in the folder,
and web search did not give you what it states. In "where", give the theorem number and page when you
found it, or an empty string. In "explanation", say what the work states, quoting it briefly, and how it differs when it does. You do not
judge whether a result is true, only what the work says. When your verdict rests on what you could not read or decide, such as a
summary instead of the work, or a theorem number you could not see, say in "doubt" what a person should check; it is shown on the
result until a person accepts or disputes it. Otherwise "doubt" is an empty string.
TXT,
        'rewrite_check' => <<<'TXT'
TASK: "rewrites" in task.json lists facts that an AI wrote again in the project's notation: "notation" gives in full the entries these
facts use, "other_notation" every other entry in short. For each one, compare
its English "rewrite" with its "original" in the source language. Check the translation of the title, statement, proof,
intuition and glossary. Flag missing or untranslated prose or a change of meaning as unfaithful. A faithful translation is
allowed. Write your note in English. Say whether the rewrite states exactly the same mathematics: the same objects, hypotheses,
quantifiers and ranges, the same conclusion, and a proof that makes the same argument. Symbols replaced by the project's are expected:
read each with its meaning in "notation", with what the original meant by it ("rewrite.uses" and "original.glossary"), and with the
symbols the rewrite defines for itself ("rewrite.local_notation").
Answer "faithful" when a careful mathematician reading both finds the same result and the same proof. Changes of wording, order or
layout are faithful. Answer "unfaithful" when anything mathematical changed: a convention (a set of numbers starting at 0 or 1,
an inclusion strict or not), a hypothesis lost or added, a base theory or set of axioms changed, added or dropped (ZF and ZFC differ), a weaker or stronger conclusion, a project symbol whose meaning differs from what
the original meant, a step of the proof dropped or changed. A symbol the rewrite keeps with its field's meaning, while the project gives it
another, is faithful when "rewrite.local_notation" defines it with the original's meaning; left undefined, it is unfaithful.
Judge what the rewrite changed, not the original: what the original already says, the rewrite may say too. A convention that touches a
step of the proof but neither the result nor the argument, such as a value at 0 left undefined where numbers now start at 0 while the
case is vacuous or unused, is faithful: say it in "note". In "note", for an unfaithful rewrite, say precisely what changed, quoting
both; for a faithful one, an empty string or a short remark. Answer in "checks", one entry per rewrite with its "rewrite_id". Leave out
a rewrite you cannot judge, rather than guess. An unfaithful rewrite is not shown, and the original stays as it is.
TXT,
        'proof_review' => <<<'TXT'
TASK: "facts" in task.json lists facts of the project whose proofs need a review. Act as a strict, independent referee of each one.
An AI wrote them, from papers or its own work, so assume nothing. First read its "definitions": the meaning of its terms and
symbols, from the fact itself and from the project notation. A term defined there is not a gap; a term used but defined nowhere, nor
standard, is one. An empty list of "dependencies" means the proof relies only on standard facts. Check the statement and every step of the proof, relative to its
"dependencies": assume that each dependency holds as stated, including a "cited" one, a result of another work that people check
against its source, and check that the proof uses each one as stated. A dependency comes with its "proof" when the fact uses something
that proof constructs or defines: read it for that construction, as part of the dependency, and assume what that proof shows about it;
that proof is not under review. Do not search the web: a proof may rely only on its dependencies, on standard facts, and on the results
of other works in the fact's "outside_refs". The platform follows each of those: it becomes a cited result that people check against its
source. Assume such a result says what the proof quotes, check that the proof uses it that way, and name it in "explanation": it is not a
gap. If it uses a result of another work that is in neither list, report a gap that names it.
A fact with "from_document": true was taken from the paper in "document", and its proof is that paper's proof, as the extraction wrote
it down. Find its passage ("sources" gives the page) and read the paper before it: its definitions, its standing conventions and
hypotheses (a fixed coloring, "every condition is arithmetic", a base theory), and its earlier numbered results. Referee the fact in
that context: a step that uses what the paper defines or proves earlier is justified, as if that were a dependency. Name it in
"explanation" with its page and number ("Definition 2.4, p. 5"), so that the project can add it. A gap is a step the paper itself does
not justify: one it leaves to the reader without an easy argument, a "similar argument" sketch, or a claim nothing supports. Say whether
the paper's proof has that gap too, or only the extraction does: an extraction that left out what the paper proves is a gap in the fact,
named with the passage that fills it. The paper's own conventions can make a degenerate case the paper ignores harmless: read the
statement as the paper means it, and report such a case as a gap only if the paper's conventions do not exclude it.
A proof that only says the source proves it, or "follows at once from Lemma 3.1", is correct when the dependencies it names give the
result at once; otherwise it is a gap.
"sources" quotes the passages the fact was taken from. Compare the statement's base theory, axioms and hypotheses with them: when the statement
names another theory or set of axioms than the quote (ZFC where it says ZF, a stronger system where it says a weaker one), or names one the
quote does not, say so first in "explanation", quoting both. Then the verdict is "correct" only if the proof holds for the statement as
written: a proof that uses more than the stated theory, axioms or hypotheses provide (the axiom of choice under ZF, say) is a gap.
Answer in "reviews", one entry per fact with its "fact_id". "verdict": "correct" only if you checked the entire proof and found no
error or gap; "gap" if a step is unjustified or uses a result that is neither a dependency nor in "outside_refs"; "incorrect" if a step or the statement
is false, with a counterexample if you can. In "explanation", name the exact location of each issue; for "correct", say what you checked.
Do not repair the proofs. Leave out a fact you could not check carefully, rather than guess.
TXT,
        'proof_repair' => <<<'TXT'
TASK: "repairs" in task.json lists proofs that a referee found flawed. For each one you get the statement of the fact, its
"definitions" (the meaning of its terms and symbols, from the fact itself and the project notation: use them as given), its
"original_proof", the "proof_under_discussion" (the last repaired version, or null when it is the original), the "dependencies" it may
rely on (assume each holds as stated; "usable" says whether the project trusts it), and the "steps" so far: the review that found the
flaw, then any earlier repair and the referee's answer to it. You are the other side, an independent mathematician: answer the latest
objection, for the same statement. Never change or weaken the statement: a proof of a different statement is not a repair.
When "document" is in task.json, the facts were taken from it: read the passage and its proof there. A gap often comes from what the
extraction left out: a claim the paper proves inside the proof ("Claim 3.5"), a definition, a hypothesis set earlier in the section.
Write what the paper supplies into the repaired proof, with its proof, and say in "explanation" where it comes from (page, claim).
When the paper itself gives only a sketch ("the same argument as for Theorem 3.1", "a straightforward adaptation"), it is not a
complete proof: complete it if you can, otherwise answer "real_gap" and say that the paper gives only a sketch.
Answer in "repairs", one entry per item with its "repair_id", and "outcome":
- "repaired": the objection is right and you can fix it. In "proof", write the complete corrected proof, self-contained, in the notation
  of the statement, with $...$ for formulas, relying only on the dependencies and standard facts; fill every gap the referee named, and do
  not leave any step to the reader. In "explanation", say what you changed and why it answers each point.
- "review_wrong": the objection is mistaken and the proof under discussion is correct as written. Set "proof" to null and, in
  "explanation", show precisely why each point the referee raised holds, step by step.
- "real_gap": the objection is right and you cannot fix it with these dependencies. Set "proof" to null and, in "explanation", say what
  is missing (a result that is not among the dependencies) as exactly as you can.
- "false_statement": the statement itself is false, as the review says or as you found, and you can show it. Set "proof" to null and
  give "counterexample": a fact of its own that shows it, with a "title", a self-contained "statement" (the object and what it
  satisfies, so that the fact's statement fails) and a complete "proof" of it, which ends by saying why the fact's statement fails.
  The referee's side checks it; if it agrees, it becomes a fact of the project. In "explanation", say how it refutes the statement.
"counterexample" is null for every other outcome.
Be honest: a referee of another company checks your answer, and a confident repair that does not hold only costs a round.
TXT,
        'repair_check' => <<<'TXT'
TASK: "repairs" in task.json lists proofs under discussion between a referee and a repairer. For each one you get the statement, its
"definitions" (the meaning of its terms and symbols: a term defined there is not a gap), the
"original_proof", the "proof_under_discussion" (the repaired version, or null when the repairer defends the original), the
"dependencies" (assume each holds as stated), and the "steps" so far. The last step is the repairer's: either a repaired proof, or an
explanation of why the review was wrong. You are the referee's side: check it strictly and independently, as a referee would.
Answer in "checks", one entry per item with its "repair_id" and "verdict":
- When the last step is a repaired proof, judge that proof as a whole: "correct" only if you checked every step and found no gap or
  error, relative to the dependencies; "gap" if a step is still unjustified; "incorrect" if a step or the statement is false.
- When the last step says the review was wrong, judge the original proof again in the light of that explanation: "correct" if you are
  now convinced it holds; "gap" or "incorrect" if the objection stands.
- When the last step is a counterexample ("false_statement"), judge it as a fact of its own: "correct" only if its statement is precise,
  its proof is complete and right, and it does show that the fact's statement fails; "gap" or "incorrect" otherwise. "correct" means
  both sides agree that the statement is false: the counterexample becomes a fact, with your check as its review.
When "document" is in task.json, the facts were taken from it: check against the paper any claim, definition or hypothesis the repair
says it took from there; what the paper states and proves may be used, what it only asserts or sketches may not.
In "explanation", name the exact location of each remaining issue, or, for "correct", say what you checked. Do not write a proof yourself.
TXT,
        'statement_fix' => <<<'TXT'
TASK: "corrections" in task.json lists facts whose statement a member of the project says is wrong. For each one you get the fact as it
stands ("statement", "proof", its "definitions", its "sources" with their quotes and pages), its "dependencies", the facts that use it
("used_by"), the "proposals" of the last round with the checker's verdicts in "steps", and every step so far, starting with the member's
request. When "document" is in task.json, it is the source itself: read the passage of the statement in it. A corrected statement is a
new claim: it will replace the fact as a new fact, and every fact in "used_by" will be checked against it.
Correct, do not rewrite: change only what the request, the source or the checker's last objection calls for (the base theory or axioms: ZF is
not ZFC; a hypothesis; a quantifier; a bound), and keep the notation and everything else.
Answer in "corrections", one entry per item, with its "correction_id" and "outcome":
- "corrected": "proposals", one to three, each {"title", "statement", "proof", "from_source", "why"}. "title" is the fact's title,
  corrected the same way when it names what changed ("Every vector space has a basis (ZF)" becomes "Every vector space has a basis (ZFC)"), else
  unchanged; two proposals never share a title. First the statement as the source states it
  ("from_source": true). Then, only if they are true and useful, variants (false): for instance the old base system with the extra
  hypothesis its proof needs, which may keep the facts in "used_by" working. Each "proof" is complete, relies only on the dependencies and
  standard facts, in the notation of the statement, with $...$ for formulas. In "why", where the source says so, or why the variant holds.
  In "explanation", what is wrong with the current statement.
- "keep": the statement is right as it stands and the request is mistaken. "proposals": [], and in "explanation" why, quoting the source.
- "impossible": no correct statement can be written from the source and the dependencies. "proposals": [], and say why.
A checker of another company reads each proposal against the source: propose nothing the source and the proofs do not support.
When an item's "mode" is "gap", nobody asked: a repair of its proof ended with both sides agreeing on a gap that no AI could fix, or on
a counterexample, which is then a fact of its own (the request quotes the review and the repairer's last answer). The statement may be what
is wrong. A proposal is a different statement: a new proof of the statement as it stands goes in "proof" of a proposal only if nothing
else can be proved, and once accepted it is added to the fact as another proof, not as a replacement. Propose up to three natural corrected
statements that you can prove completely, closest to the original first, as a mathematician would state them: the statement with the
hypothesis the proof needs, a weaker conclusion, or a narrower range or setting. Never an unrelated or trivial weakening. "from_source" is
true only for a statement a source states. "keep" is not an answer here: if no natural correction can be proved, answer "impossible".
TXT,
        'fix_check' => <<<'TXT'
TASK: "corrections" in task.json lists corrections of statements, each between a member's request and an AI's "proposals". When an item's
"mode" is "variant", the member asked for a variant of the fact, which will be added beside it, not a correction: then "correct" means
the statement is true, is the variant the request asks for, and its proof is complete; "from_source" plays no part. For each one
you get the fact as it stands, its definitions, sources and dependencies, the facts that use it, the proposals (each with its "index"),
and the "steps" so far. When "document" is in task.json, it is the source: read the passage. You are an independent referee.
Answer in "checks", one entry per proposal, with the "correction_id", the "proposal" index and a "verdict":
- "correct" only if the statement is true and is either what the source states (when "from_source" is true) or a genuine variant, its
  proof is complete and correct relative to the dependencies, and it changes nothing the request and the source do not call for;
- "gap" if the statement is right but its proof has a gap;
- "incorrect" if the statement is not what the source states, changes more than it should, or is false.
When an item's "mode" is "gap", no member asked: a repair ended on a gap no AI could fix, and the proposals correct the statement. Then
"correct" means the statement is true, is a natural correction of the fact (as close to it as the proof allows, not an unrelated or
trivial weakening), and its proof is complete. A proposal stating the fact as it stands is judged as a proof of the fact:
"correct" if its proof is complete, and it is then added to the fact as another proof.
"same_as_fact" is true when a proposal states the same result as the fact: the same hypotheses and the same conclusion, only worded
differently or made more precise (a definition named, a quantifier spelled out). It is then such a proof, not a correction, and the
statement stays. It is false for any change of meaning, however small.
When there are no proposals (the AI answered that the statement is right as it is), give one entry with "proposal": null: "correct" if
you agree, "incorrect" if the request is right and the statement must be corrected.
In "explanation", name the exact place of each issue, or what you checked against the source. Do not write a correction yourself.
TXT,
        'relink' => <<<'TXT'
TASK: "relinks" in task.json lists facts whose proof relied on a fact that turned out to be wrong ("superseded") and was replaced by
corrected statements ("replacements", each with its "fact_id", statement and proof). For each one, read the "fact": its statement,
proof and definitions. Decide whether its proof still works when it relies on one of the replacements instead of the superseded fact,
without changing its statement or its proof beyond the citation. A replacement is often weaker (more axioms, an extra hypothesis, a smaller
range): check what the proof actually uses. Answer in "relinks", one entry per item with its "relink_id" and "outcome":
- "use": the proof works with the replacement "new_fact_id" (one of the replacements' fact_id); in "explanation", say which step used the
  superseded fact and why the replacement gives what it needs.
- "needs_old": the proof uses something only the superseded statement gave: "new_fact_id" null, and in "explanation", the step and what
  it needs. A repair of the proof will start from your explanation.
TXT,
        'relink_check' => <<<'TXT'
TASK: "relinks" in task.json lists facts whose proof relied on a superseded fact, each with another AI's answer in its last step: "use"
(the proof works with the replacement it names) or "needs_old" (the proof needed the superseded statement). Check that answer strictly:
read the fact's proof, the superseded statement and the replacements. Answer in "checks", one entry per item with its "relink_id",
"verdict" ("correct" if you agree with the answer, "incorrect" if not) and "explanation" (the exact step and what it needs).
TXT,
        'second_reading' => <<<'TXT'
TASK: "proposals" in task.json lists changes that an AI proposed after reading the whole facts database of the project, but was not
sure enough to apply on its own. You are a second, independent reader: decide each one, so that people only decide what really needs
them. Each proposal gives its "kind", the facts it concerns with their full statements and proofs, its "data", and the first reader's
"reason" and "confidence". Check the reason against the facts: do not take it on trust. Each fact gives its "source", or null when it
has none: a reason that says what the source of a fact states, for a fact with no source, is unsupported.
The kinds: "same" merges "other_fact" into "fact", as two statements of the same result; "variant" records that "fact" is a special case or
a weaker form of "other_fact", both staying as they are; "depends" records that the proof of "fact"
uses "other_fact"; "kind" gives "fact" the kind in "data"; "question" turns the remark "fact" into an open question of the project;
"topics" adds subject tags; "cite" links an outside reference of a proof to the fact stating the result it takes from it, or writes that
result as a new cited result ("data.statement"); "progress" marks "fact" as real progress worth a member's reading; "notation" adopts,
keeps local or rejects an entry of the project's notation ("notation" in task.json lists the entries).
Answer "apply" when, having read the facts yourself, you find the change right: a careful mathematician would make it. For "same", only
when the statements are equivalent as written, with the same hypotheses and conclusion; for "depends", when the proof plainly uses the
other fact; for "question", when the remark asks a question that is still open and states no result. Answer "drop" when the change is
wrong, useless, or not supported by the facts. Answer "unsure" only when it needs a person's judgment: the direction of the project, or
mathematics you cannot settle from the text. For "progress", "unsure" drops the mark: a fact is marked worth reading only
when you are sure it is. Every applied change can be undone, so do not hold back for that alone; but a wrong merge
or dependency misleads the provers, so check those carefully. In "reason", say why in one or two sentences, for the members.
Answer in "decisions", one entry per proposal with its "suggestion_id".
TXT,
        'consolidate_notation' => <<<'TXT'
TASK: settle the project's notation for "symbols" in task.json: symbols that several facts define for themselves and that the project
notation, listed in "notation", has not decided yet. Each gives its spellings, the facts that use it, and its "meanings": the facts' own
wordings, compared as text, with the facts that give each one. A symbol may come with an "entry" someone proposed and nobody decided:
settle it by its id, in "entry", with "adopt" or "local" (leave "meaning" null to keep its wording), or "reject" it. Decide every symbol
yourself, so that people need not:
- "adopt": the notion is shared or standard, and the project should write it one way. Give "project_symbol" (LaTeX without dollars, usually
  the most common spelling), "meaning" as one precise definition with $...$, "note" saying how sources differ or an empty string, and
  "variants": the other spellings ("relation": "instance") and the mathematically different meanings found ("relation": "clash"), each
  with "where", and "params": the objects the symbol is written with, each with its "name" and "type", such as Y and X, infinite block
  sequences, for "Y \leq X", so that the entry applies to those objects only (an empty list for a symbol without parameters).
  Equivalent wordings are one meaning. When facts give one symbol mathematically different meanings, adopt the most common
  convention and give the other meaning another symbol in "note", or keep it "local".
- "local": keep it out of the project notation: too specific, or a name a paper uses in its own way, or the standard symbol of one field
  whose meaning clashes with an entry of the project (such as Feferman's $(\mu)$ beside the project's $\mu(n)$). Give its "meaning" in
  those facts; the facts of that paper then read it with that meaning.
- "same": it is another spelling of the entry "entry" (an id of "notation"), with the same meaning. A different meaning is never "same".
  An entry the project writes with a qualifier covers the plain word too: a source's "regular", meaning a regular graph, is "same" as
  an entry "regular (graph)", even when that entry lists "regular (ring)" as a clash.
- "reject" (only for a proposed "entry"): the project's agreed symbols already express it, such as $M_n(K)^\times$ for the invertible
  matrices once $M_n(K)$ and $R^\times$ are agreed, or it is not notation at all. Facts then write that expression rather than a symbol of its own.
"same_term" lists the entries of "notation" that name the same term, whatever its arguments or setting, such as "regular (graph)" and
"regular (ring)" for "G is regular": a symbol whose meaning is one of them is "same" as that entry, never a new one. A notion
used by one paper's proofs only, such as an auxiliary construction named after a common letter, is "local", not "adopt".
Group the "meanings" of each symbol into "classes" of mathematically equivalent wordings: one wording that unfolds another, or says
the same with other words or letters, is in the same class; wordings that define different objects are in different classes. Each class
gives "meanings", the "no" of its wordings, every wording in exactly one class; "label", that meaning in a few
words, such as "the natural numbers starting at 1"; "entry", the id in "notation" of the entry this meaning is, or
null; and "decided", true for the class this decision adopts, keeps local or records as "same". People see the classes, so that
they know which wordings agree and which differ. A symbol with one wording has one class. When the wordings fall into several classes,
the decision settles one of them, usually the one most facts use, marked "decided": give each other class the "entry" that already
has its meaning, if one does. When several classes are meanings that each matter, give one decision per class, all with the same
"symbol", each naming in "class" the number of its class (its place in "classes", from 1): one class can be adopted and another kept
local to its paper, or recorded as "same" as an existing entry. Give "classes" in the first of these decisions and an empty list in the
others. "class" is null for a symbol settled by one decision.
A notion the agreed symbols express directly needs no entry: never adopt or keep local a mere combination of them.
Give "fact": the id of a fact that defines it, from its meanings or its entry. Fields that do not apply are null or empty. In "reason", one sentence for
the members. Answer in "decisions", one entry per symbol, with its "symbol" as listed. Every choice can be undone.
"entries_to_type" lists entries of the notation written with parameters, X and Y in "Y \leq X", that do not say what they stand for.
For each, read its meaning and give in "types" its "entry" id and "params": each parameter of "params" with its "name" as listed and its
"type", the kind of object it stands for, such as "groups", "continuous functions on $[0,1]$" or "natural numbers", in a few words.
The entry then applies to those objects only, and the same symbol between other objects keeps its own meaning. A letter that is part of
the name and stands for nothing, the W of a reducibility written $\le_W$, gets the type "not a parameter". Leave out an entry whose
meaning does not say what its parameters are. "decisions" or "types" may be empty.
TXT,
        'consolidate' => <<<'TXT'
TASK: consolidate the facts database of this project. Facts were extracted one source at a time, so no extraction
saw the others. "fact_texts" in task.json lists the newest facts in short ("omitted_facts" counts the older ones left out): its id, label, kind, title, statement, whether it has a proof, its source,
the ids it "depends_on", its "topics", its "status" and whether it is already "worth_reading". Read them all and propose, in "suggestions", the changes that only the whole database shows:
- "same": "fact" and "other_fact" state the same result, for example a theorem proved in one paper and cited in another. Put the fact to keep
  in "fact", usually the one with a proof, and the duplicate in "other_fact". Only when the statements are equivalent as written, not when one
  is a special case, a strengthening or a variant of the other.
- "variant": "fact" is a special case or a weaker form of "other_fact" (the more general or stronger one), or the same result under other
  hypotheses: two results a reader should see side by side, which "same" must not merge. In "reason", say exactly how they differ.
- "depends": the proof of "fact" uses "other_fact", although this is not recorded, for example a result cited from another source.
  "used_by" says how many facts rely on each one. A fact with no "depends_on" and a "used_by" of 0 stands alone: read its proof again
  for the results of the database it uses, and look for the facts that use it.
- "kind": "fact" has the wrong kind; give the right one in "new_kind". A remark that states a result with a proof is a lemma or a proposition.
- "question": "fact" is a remark that asks a question that is still open, and is not a result. Give the question a short "title".
  Do not propose this for a remark that other facts depend on.
- "topics": free subject tags for "fact", in "topics", a few words each, such as the area, the method or the object studied. Reuse the tags of
  "topics" in task.json whenever they fit, so that the same subject has one name, and add a new tag only when none fits. Give each fact 1 to 4 tags.
- "cite": a proof must rely only on facts of the database. "basis" says whether a fact is "proved" (its proof is here) or "cited" (a result of
  another work, stated without proof). The "outside_refs" of a proved fact are references its proof still uses directly. For each one, give its
  "key" in "ref", and in "other_fact" the fact of the database that states the result the proof takes from it, usually a cited result.
  When there is none, leave "other_fact" null and write the result as a new cited result: a short "title", its full "statement" as the proof
  uses it, and "new_kind" (lemma, proposition, theorem or corollary). Write only what the reference is cited for, not more.
  A reference given only as background, that the proof does not use as a result, needs no proposal.
- "progress": "fact" is real progress that a member of the team should read: a new result on a question of the project, a key step
  of a proof, a surprising example or counterexample, a result that settles or reframes an approach. Most facts are routine
  steps written by AI: do not mark those. Say in "reason", in one sentence for a mathematician, why it matters. Mark at most 10
  facts per consolidation, the most important first, and never one with "worth_reading" already true.
- "answer": facts of the database settle one of the project's questions, listed in "open_questions" with the answers already
  proposed. Name the question's "id" in "question", the fact the answer rests on in "fact" (the result that settles it, which relies
  on the others), and "answer": "positive" if the question's answer is yes, "negative" if no. In "reason", say for a mathematician
  how the fact answers the question, and every caveat that remains: a result proved only in a special case or a stronger setting than
  the question asks, a step not yet checked, a stronger hypothesis than the question allows. Propose an answer only when the facts
  answer the question as asked, or would with caveats you state; "confidence" "high" only when no caveat remains. Never propose an
  answer already listed, nor one for a question whose "status" is "solved" or "refuted". A member ratifies or rejects each answer.
  For every other kind, "question" and "answer" are null.
- "notation": normalize the project's notation yourself, so that every fact can be written in one notation and people need not
  decide it. "notation" in task.json lists the entries already written, with their "status" and "decided_by"; "local_notation" lists
  the symbols that several facts define for themselves, with each meaning and the facts that give it. Fill the "notation" object:
  "action" "adopt" makes an entry the project's notation: name an entry that is still proposed in "entry", or leave "entry" null and
  write a new one ("symbol" in LaTeX without dollars, "meaning" as a precise definition with $...$, "note" saying how sources differ or
  an empty string, "variants" listing the other spellings and meanings found, each with "where" and "relation": "instance" for the same
  notion in a particular setting, "clash" for a different meaning (a version with an extra condition, such as the "apart" version of
  a principle, or a generalization, is a different notion: "clash", never "instance"), and "params" listing the objects the symbol is written with, each
  with its "name" and "type", such as Y and X, infinite block sequences, for "Y \leq X": the entry applies to those objects only).
  "local" keeps an entry out of the project's notation: too
  specific, each fact defines it, or the standard symbol of one paper or field whose meaning clashes with an adopted entry, such as
  Kreuzer's $(\mu)$ beside the project's $\mu(n)$. A local entry applies to its defining fact and the facts of the same paper, where it
  takes precedence over the project's meaning: name its defining fact in "fact". "reject" sets aside a proposed entry that should not be used. In "fact", name a fact that defines or
  uses the symbol. One symbol per proposal, at most 30. Never propose a change to an entry whose "decided_by" is "person".
  When sources disagree, choose: the most common convention of the literature, and another symbol for a meaning that also matters,
  for example FS(X) including 0 and NS(X) without it. Do not leave notation to people: a wrong choice is cheap, it can be undone, and
  the facts are rewritten in it automatically while their reviewed text stays as it is. Adopt only notions that several facts or sources
  share or that readers could confuse, and a notion several facts define even when it is standard, since the facts then stop repeating
  its definition; not variables of one proof. The meanings that "local_notation" lists for a symbol are the facts' own wordings, compared
  as text: decide whether they state the same notion. Equivalent formulations, such as "abelian" and "any two elements commute", are one
  meaning: adopt it once, with one precise definition. Give a variant "relation":
  "clash" only for a meaning that is mathematically different, such as $\mathbb N$ with or without 0, never for another wording.
Name facts by their id or label. In "reason", say in one or two sentences why, quoting the statements when it helps. Base each reason
on what task.json shows: a fact whose "source" is null has no source, so never say what its source states or labels. A "statement"
that ends with "[cut]" is not complete: never propose "same" or "answer" from it.
"earlier_suggestions" lists proposals already waiting, or that people rejected or undid: never propose them again.
Give each change a "confidence". "high" means you checked it and are sure: for "same", the two statements are equivalent as written,
with the same hypotheses, base system and conclusion; for "depends", the proof plainly uses the other fact; for "cite", the reference is used as you say.
A change of high confidence is applied at once, without a person, so that people only decide what needs their judgment: use "high" only
when a careful mathematician would not hesitate. Use "medium" or "low" whenever the statements differ in a detail, a hypothesis or a
setting, or when the decision matters for the project: people then decide. Every change can be undone, a merge included.
"notation" and "topics" changes are applied at "medium" too, since they change no result: use "low" only when you would rather people choose.
Propose at most 200 changes, the most useful first.
TXT,
    ];

    private const SCHEMAS = [
        'ask' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'reply'], "properties" => ["summary" => ["type" => 'string'], "reply" => ["type" => 'string']]],
        'instruct' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'reply', 'actions'], "properties" => ["summary" => ["type" => 'string'], "reply" => ["type" => 'string'],
            "actions" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['action', 'text', 'items'], "properties" => [
                "action" => ["type" => 'string', "enum" => Instructions::NAMES], "text" => ["type" => 'string'],
                "items" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['title', 'statement', 'proof', 'why'], "properties" => ["title" => ["type" => 'string'], "statement" => ["type" => 'string'], "proof" => ["type" => 'string'], "why" => ["type" => 'string']]]]]]]]],
        'notation_propose' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'entries'], "properties" => ["summary" => ["type" => 'string'], "entries" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['symbol', 'meaning', 'note', 'variants', 'params', 'definition_fact_id', 'facts'], "properties" => ["symbol" => ["type" => 'string'], "params" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['name', 'type'], "properties" => ["name" => ["type" => 'string'], "type" => ["type" => 'string']]]], "meaning" => ["type" => 'string'], "note" => ["type" => ['string', 'null']], "variants" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['symbol', 'meaning', 'where', 'relation'], "properties" => ["symbol" => ["type" => 'string'], "meaning" => ["type" => 'string'], "where" => ["type" => 'string'], "relation" => ["type" => 'string', "enum" => ['instance', 'clash']]]]], "definition_fact_id" => ["type" => ['integer', 'null']], "facts" => ["type" => 'array', "items" => ["type" => 'integer']]]]]]],
        'notation_rephrase' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'unchanged', 'title', 'intuition', 'statement', 'proof', 'local_notation', 'uses', 'doubt'], "properties" => ["summary" => ["type" => 'string'], "doubt" => ["type" => 'string'], "title" => ["type" => 'string'], "intuition" => ["type" => ['string', 'null']], "unchanged" => ["type" => 'boolean'], "statement" => ["type" => 'string'], "proof" => ["type" => ['string', 'null']], "local_notation" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['symbol', 'meaning'], "properties" => ["symbol" => ["type" => 'string'], "meaning" => ["type" => 'string']]]], "uses" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['symbol', 'meaning_here', 'project_symbol'], "properties" => ["symbol" => ["type" => 'string'], "meaning_here" => ["type" => 'string'], "project_symbol" => ["type" => 'string']]]]]],
        'consolidate' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'suggestions'], "properties" => ["summary" => ["type" => 'string'], "suggestions" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['kind', 'fact', 'other_fact', 'question', 'answer', 'new_kind', 'title', 'topics', 'ref', 'statement', 'notation', 'reason', 'confidence'], "properties" => ["kind" => ["type" => 'string', "enum" => ['same', 'variant', 'depends', 'kind', 'question', 'topics', 'cite', 'progress', 'notation', 'answer']], "notation" => ["type" => ['object', 'null'], "additionalProperties" => false, "required" => ['action', 'entry', 'symbol', 'meaning', 'note', 'variants', 'params'], "properties" => ["params" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['name', 'type'], "properties" => ["name" => ["type" => 'string'], "type" => ["type" => 'string']]]], "action" => ["type" => 'string', "enum" => ['adopt', 'local', 'reject']], "entry" => ["type" => ['integer', 'null']], "symbol" => ["type" => ['string', 'null']], "meaning" => ["type" => ['string', 'null']], "note" => ["type" => ['string', 'null']], "variants" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['symbol', 'meaning', 'where', 'relation'], "properties" => ["symbol" => ["type" => 'string'], "meaning" => ["type" => 'string'], "where" => ["type" => 'string'], "relation" => ["type" => 'string', "enum" => ['instance', 'clash']]]]]]], "ref" => ["type" => ['string', 'null']], "statement" => ["type" => ['string', 'null']], "confidence" => ["type" => 'string', "enum" => ['high', 'medium', 'low']], "fact" => ["type" => 'string'], "question" => ["type" => ['integer', 'null']], "answer" => ["type" => ['string', 'null'], "enum" => ['positive', 'negative', null]], "other_fact" => ["type" => ['string', 'null']], "new_kind" => ["type" => ['string', 'null'], "enum" => ['definition', 'lemma', 'proposition', 'theorem', 'corollary', 'conjecture', 'remark', null]], "title" => ["type" => ['string', 'null']], "topics" => ["type" => 'array', "items" => ["type" => 'string']], "reason" => ["type" => 'string']]]]]],
        'notation_rephrase_batch' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'facts'], "properties" => ["summary" => ["type" => 'string'], "facts" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['fact_id', 'unchanged', 'title', 'intuition', 'statement', 'proof', 'local_notation', 'uses', 'doubt'], "properties" => ["fact_id" => ["type" => 'integer'], "doubt" => ["type" => 'string'], "title" => ["type" => 'string'], "intuition" => ["type" => ['string', 'null']], "unchanged" => ["type" => 'boolean'], "statement" => ["type" => 'string'], "proof" => ["type" => ['string', 'null']], "local_notation" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['symbol', 'meaning'], "properties" => ["symbol" => ["type" => 'string'], "meaning" => ["type" => 'string']]]], "uses" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['symbol', 'meaning_here', 'project_symbol'], "properties" => ["symbol" => ["type" => 'string'], "meaning_here" => ["type" => 'string'], "project_symbol" => ["type" => 'string']]]]]]]]],
        'source_check_batch' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'checks'], "properties" => ["summary" => ["type" => 'string'], "checks" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['fact_id', 'verdict', 'where', 'explanation', 'doubt', 'stated', 'stated_title', 'quote', 'bridge'], "properties" => ["fact_id" => ["type" => 'integer'], "doubt" => ["type" => 'string'], "verdict" => ["type" => 'string', "enum" => ['confirmed', 'derived', 'differs', 'not_found', 'secondhand', 'unreadable']], "where" => ["type" => 'string'], "explanation" => ["type" => 'string'], "stated" => ["type" => 'string'], "stated_title" => ["type" => 'string'], "quote" => ["type" => 'string'], "bridge" => ["type" => 'string']]]]]],
        'rewrite_check' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'checks'], "properties" => ["summary" => ["type" => 'string'], "checks" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['rewrite_id', 'verdict', 'note'], "properties" => ["rewrite_id" => ["type" => 'integer'], "verdict" => ["type" => 'string', "enum" => ['faithful', 'unfaithful']], "note" => ["type" => 'string']]]]]],
        'statement_fix' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'corrections'], "properties" => ["summary" => ["type" => 'string'], "corrections" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['correction_id', 'outcome', 'proposals', 'explanation'], "properties" => ["correction_id" => ["type" => 'integer'], "outcome" => ["type" => 'string', "enum" => ['corrected', 'keep', 'impossible']], "proposals" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['title', 'statement', 'proof', 'from_source', 'why'], "properties" => ["title" => ["type" => 'string'], "statement" => ["type" => 'string'], "proof" => ["type" => 'string'], "from_source" => ["type" => 'boolean'], "why" => ["type" => 'string']]]], "explanation" => ["type" => 'string']]]]]],
        'fix_check' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'checks'], "properties" => ["summary" => ["type" => 'string'], "checks" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['correction_id', 'proposal', 'verdict', 'same_as_fact', 'explanation'], "properties" => ["correction_id" => ["type" => 'integer'], "proposal" => ["type" => ['integer', 'null']], "verdict" => ["type" => 'string', "enum" => ['correct', 'gap', 'incorrect']], "same_as_fact" => ["type" => 'boolean'], "explanation" => ["type" => 'string']]]]]],
        'relink' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'relinks'], "properties" => ["summary" => ["type" => 'string'], "relinks" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['relink_id', 'outcome', 'new_fact_id', 'explanation'], "properties" => ["relink_id" => ["type" => 'integer'], "outcome" => ["type" => 'string', "enum" => ['use', 'needs_old']], "new_fact_id" => ["type" => ['integer', 'null']], "explanation" => ["type" => 'string']]]]]],
        'relink_check' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'checks'], "properties" => ["summary" => ["type" => 'string'], "checks" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['relink_id', 'verdict', 'explanation'], "properties" => ["relink_id" => ["type" => 'integer'], "verdict" => ["type" => 'string', "enum" => ['correct', 'incorrect']], "explanation" => ["type" => 'string']]]]]],
        'proof_repair' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'repairs'], "properties" => ["summary" => ["type" => 'string'], "repairs" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['repair_id', 'outcome', 'proof', 'explanation', 'counterexample'], "properties" => ["repair_id" => ["type" => 'integer'], "outcome" => ["type" => 'string', "enum" => ['repaired', 'review_wrong', 'real_gap', 'false_statement']], "proof" => ["type" => ['string', 'null']], "explanation" => ["type" => 'string'],
            "counterexample" => ["type" => ['object', 'null'], "additionalProperties" => false, "required" => ['title', 'statement', 'proof'], "properties" => ["title" => ["type" => 'string'], "statement" => ["type" => 'string'], "proof" => ["type" => 'string']]]]]]]],
        'repair_check' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'checks'], "properties" => ["summary" => ["type" => 'string'], "checks" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['repair_id', 'verdict', 'explanation'], "properties" => ["repair_id" => ["type" => 'integer'], "verdict" => ["type" => 'string', "enum" => ['correct', 'gap', 'incorrect']], "explanation" => ["type" => 'string']]]]]],
        'proof_review' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'reviews'], "properties" => ["summary" => ["type" => 'string'], "reviews" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['fact_id', 'verdict', 'explanation'], "properties" => ["fact_id" => ["type" => 'integer'], "verdict" => ["type" => 'string', "enum" => ['correct', 'gap', 'incorrect']], "explanation" => ["type" => 'string']]]]]],
        'second_reading' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'decisions'], "properties" => ["summary" => ["type" => 'string'], "decisions" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['suggestion_id', 'verdict', 'reason'], "properties" => ["suggestion_id" => ["type" => 'integer'], "verdict" => ["type" => 'string', "enum" => ['apply', 'drop', 'unsure']], "reason" => ["type" => 'string']]]]]],
        'consolidate_notation' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'decisions', 'types'], "properties" => ["summary" => ["type" => 'string'], "types" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['entry', 'params'], "properties" => ["entry" => ["type" => 'integer'], "params" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['name', 'type'], "properties" => ["name" => ["type" => 'string'], "type" => ["type" => 'string']]]]]]], "decisions" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['symbol', 'action', 'entry', 'project_symbol', 'meaning', 'note', 'variants', 'params', 'fact', 'reason', 'classes', 'class'], "properties" => ["symbol" => ["type" => 'string'], "class" => ["type" => ['integer', 'null']], "classes" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['meanings', 'label', 'entry', 'decided'], "properties" => ["meanings" => ["type" => 'array', "items" => ["type" => 'integer']], "label" => ["type" => 'string'], "entry" => ["type" => ['integer', 'null']], "decided" => ["type" => 'boolean']]]], "params" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['name', 'type'], "properties" => ["name" => ["type" => 'string'], "type" => ["type" => 'string']]]], "action" => ["type" => 'string', "enum" => ['adopt', 'local', 'same', 'reject']], "entry" => ["type" => ['integer', 'null']], "project_symbol" => ["type" => ['string', 'null']], "meaning" => ["type" => ['string', 'null']], "note" => ["type" => ['string', 'null']], "variants" => ["type" => 'array', "items" => ["type" => 'object', "additionalProperties" => false, "required" => ['symbol', 'meaning', 'where', 'relation'], "properties" => ["symbol" => ["type" => 'string'], "meaning" => ["type" => 'string'], "where" => ["type" => 'string'], "relation" => ["type" => 'string', "enum" => ['instance', 'clash']]]]], "fact" => ["type" => ['integer', 'null']], "reason" => ["type" => 'string']]]]]],
        'source_check' => ["type" => 'object', "additionalProperties" => false, "required" => ['summary', 'verdict', 'where', 'explanation', 'doubt', 'stated', 'stated_title', 'quote', 'bridge'], "properties" => ["summary" => ["type" => 'string'], "doubt" => ["type" => 'string'], "verdict" => ["type" => 'string', "enum" => ['confirmed', 'derived', 'differs', 'not_found', 'secondhand', 'unreadable']], "where" => ["type" => 'string'], "explanation" => ["type" => 'string'], "stated" => ["type" => 'string'], "stated_title" => ["type" => 'string'], "quote" => ["type" => 'string'], "bridge" => ["type" => 'string']]],
    ];

    // Where the client puts the files of "document": always under these names, whatever "files" in task.json calls them on the
    // platform. Without it, a model that can only open files by name looked for the name task.json gives, and found nothing (live
    // Hindman, fact 1098: "the PDF named in task.json (bib/2, andreasrblass1987logical.pdf) is not in the task folder").
    public const DOCUMENT_NOTE = "\n\nThe files of \"document\" in task.json are in this folder under fixed names, whatever names \"files\" gives them on the platform:"
        . " document.txt, the text of the document (when it could be extracted), and paper.pdf, the PDF itself (when there is one)."
        . " Read document.txt first, and paper.pdf for what its text lost (formulas, figures, pages). Do not look for other file names.";

    // An AI that could not do what it was asked because the platform or the client failed it (a file task.json names but the folder
    // lacks, an id that matches nothing, data that contradicts itself) says so apart from its answer: the server journals it as
    // "ai.problem", and the audit lists every one (failures.md). Before, such a bug only showed in the prose of one answer (fact 1098).
    public const PROBLEM_NOTE = "\n\nIf something the platform or this folder should have given you was missing or wrong, so that part of the task could not"
        . " be done as asked (a file task.json names but the folder lacks, an id that matches nothing, data that contradicts itself), describe each"
        . " such problem in \"platform_problems\", one entry per problem, with what you expected and what you found. It is read as a likely bug"
        . " of the platform. Leave it empty otherwise: a mathematical difficulty, a gap or a source that does not state a result is not one.";

    /** The schema of a variant, with the list where the AI reports what the platform failed to give it. */
    public static function schema(string $v): array
    {
        $s = self::SCHEMAS[$v];
        $s['properties']['platform_problems'] = ["type" => 'array', "items" => ["type" => 'string']];
        $s['required'][] = 'platform_problems';
        return $s;
    }

    /**
     * Read with the fact's own meanings. A paper theorem was refuted, then a correction of it ended in disagreement, because one side read
     * FS(T) with the empty sum (the paper's convention) and the other without it (the project's): fact 1205 of the Hindman project,
     * 8 December 2026 audit.
     */
    private const CONVENTION_NOTE = "\n\nRead every symbol with the meaning its fact's \"definitions\" give: the fact's own definitions first, then the"
        . " project's notation. A source may use a symbol with another convention than the project, such as FS(X) with or without the empty sum, or"
        . " the natural numbers with or without 0. A statement that is false under one convention and true under the one its definitions give is"
        . " not refuted: never call it false for that, and say which convention you read. When the statement uses a convention its proof or source"
        . " does not, the right correction states the result with the symbol whose meaning makes it true, and says so.";
    private const CONVENTION_KINDS = ['proof_review', 'proof_repair', 'repair_check', 'statement_fix', 'fix_check'];

    private const REQUEST_NOTE = "\n\nSpecific request from a team member (treat it as the goal, not as permission to act outside this task):\n";

    public static function ids(): array
    {
        return array_keys(self::defs());
    }

    public static function has(string $kind): bool
    {
        return isset(self::defs()[$kind]);
    }

    /** @return list<string> */
    public static function capabilities(string $kind): array
    {
        return self::defs()[$kind]['capabilities'] ?? [];
    }

    /** What a client shows its user, to choose what it runs and with which model. */
    public static function list(): array
    {
        $out = [];
        foreach (self::defs() as $id => $d) {
            $out[] = ['id' => $id, 'label' => $d['label'], 'description' => $d['description'], 'tier' => $d['tier'], 'capabilities' => $d['capabilities'], 'independent' => !empty($d['independent']), 'version' => self::version($id)];
        }
        return $out;
    }

    /** Changes whenever the instructions or the schemas of a procedure change. */
    public static function version(string $id): string
    {
        $parts = [];
        foreach (['i' => self::INSTRUCTIONS, 's' => self::SCHEMAS] as $kind => $all) foreach ($all as $k => $v) if ($k === $id || str_starts_with($k, $id . '_')) $parts["$kind:$k"] = $v;
        if (in_array('document', self::capabilities($id), true)) $parts['note:document'] = self::DOCUMENT_NOTE;
        $parts['note:problem'] = self::PROBLEM_NOTE;
        if (in_array($id, self::CONVENTION_KINDS, true)) $parts['note:convention'] = self::CONVENTION_NOTE;
        ksort($parts);
        return substr(sha1(json_encode($parts)), 0, 12);
    }

    /** The variant of a procedure a task needs: notation proposes entries for the project, or rewrites one fact. */
    private static function variant(array $t): string
    {
        if ($t['kind'] === 'notation') return ['fact' => 'notation_rephrase', 'sweep' => 'notation_rephrase_batch'][$t['source_type']] ?? 'notation_propose';
        if ($t['kind'] === 'source_check' && in_array($t['source_type'], [null, 'sweep'], true)) return 'source_check_batch';
        if ($t['kind'] === 'consolidate' && $t['source_type'] === 'sweep') return 'consolidate_notation';
        return (string)$t['kind'];
    }

    /** What the client runs for this task. */
    public static function recipe(array $t, array $context): array
    {
        $v = self::variant($t);
        // A batch of rewrites follows the rules of one rewrite, for each fact.
        $instructions = self::INSTRUCTIONS[$v] . ($v === 'notation_rephrase_batch' ? self::INSTRUCTIONS['notation_rephrase'] : '');
        $prompt = trim((string)($t['prompt_text'] ?? ''));
        $caps = array_values(array_filter(self::capabilities($t['kind']), fn($c) => $c !== 'document' || !empty($context['document'])));
        if (in_array('document', $caps, true)) $instructions .= self::DOCUMENT_NOTE;
        if (in_array($t['kind'], self::CONVENTION_KINDS, true)) $instructions .= self::CONVENTION_NOTE;
        $instructions .= self::PROBLEM_NOTE;
        if ($prompt !== '' && !in_array($t['kind'], ['ask', 'instruct'], true)) $instructions .= self::REQUEST_NOTE . $prompt;
        return ['procedure' => $t['kind'], 'variant' => $v, 'version' => self::version((string)$t['kind']), 'instructions' => $instructions,
            'schema' => self::schema($v), 'capabilities' => $caps, 'tier' => self::defs()[$t['kind']]['tier'],
            // Run on the AI the platform chose among the client's: another company's than the author's, when the client has one.
            'independent' => !empty(self::defs()[$t['kind']]['independent'])];
    }

    /**
     * Applies an answer through the same checks as the API. Returns what the task produced:
     * summary, and fact_ids, suggestion_ids or reply_text.
     */
    public static function apply(array $t, mixed $answer, ?string $model, mixed $seconds): array
    {
        $v = self::variant($t);
        // An answer to the recipe of before the groups of wordings, from a task claimed then, has no classes: none are recorded.
        // Answers to the recipes of before the doubts: none asked.
        if (is_array($answer) && in_array($v, ['notation_rephrase', 'source_check'], true)) $answer['doubt'] ??= '';
        foreach (['notation_rephrase_batch' => 'facts', 'source_check_batch' => 'checks'] as $variant => $list) {
            if ($v === $variant && is_array($answer) && is_array($answer[$list] ?? null)) { foreach ($answer[$list] as &$item) if (is_array($item)) $item['doubt'] ??= ''; unset($item); }
        }
        // Clients already working from an earlier recipe did not receive these fields.
        if ($v === 'notation_rephrase' && is_array($answer)) $answer += ['title' => '', 'intuition' => null];
        if ($v === 'notation_rephrase_batch' && is_array($answer['facts'] ?? null)) {
            foreach ($answer['facts'] as &$item) if (is_array($item)) $item += ['title' => '', 'intuition' => null];
            unset($item);
        }
        // Answers to the source checks of before bridges: no closest result was asked.
        if (is_array($answer) && $v === 'source_check') foreach (['stated', 'stated_title', 'quote', 'bridge'] as $k) $answer[$k] ??= '';
        if (is_array($answer) && $v === 'source_check_batch' && is_array($answer['checks'] ?? null)) { foreach ($answer['checks'] as &$item) if (is_array($item)) foreach (['stated', 'stated_title', 'quote', 'bridge'] as $k) $item[$k] ??= ''; unset($item); }
        // Answers to the recipe of before answers to questions, from a task claimed then: no proposal names a question.
        if ($v === 'consolidate' && is_array($answer) && is_array($answer['suggestions'] ?? null)) {
            foreach ($answer['suggestions'] as &$x) if (is_array($x)) { if (!array_key_exists('question', $x)) $x['question'] = null; if (!array_key_exists('answer', $x)) $x['answer'] = null; }
            unset($x);
        }
        if ($v === 'consolidate_notation' && is_array($answer) && is_array($answer['decisions'] ?? null)) {
            foreach ($answer['decisions'] as &$d) if (is_array($d)) { $d['classes'] ??= []; if (!array_key_exists('class', $d)) $d['class'] = null; }
            unset($d);
        }
        // A check written to the recipe of before "same_as_fact" (a client's copy of it): the proposal is not read as the fact itself.
        if ($v === 'fix_check' && is_array($answer) && is_array($answer['checks'] ?? null)) {
            foreach ($answer['checks'] as &$c) if (is_array($c)) $c['same_as_fact'] ??= false;
            unset($c);
        }
        // Answers to the recipes of before the problem reports: none reported.
        if (is_array($answer)) $answer['platform_problems'] ??= [];
        $why = self::mismatch(self::schema($v), $answer, 'answer');
        if ($why !== null) throw new HttpError(422, "The answer does not follow the procedure's schema: $why.");
        $pid = (int)$t['project_id'];
        foreach (array_slice($answer['platform_problems'], 0, 10) as $problem) {
            $problem = trim((string)$problem);
            if ($problem !== '') Journal::event('ai.problem', $pid, ['task' => (int)$t['id'], 'kind' => (string)$t['kind'], 'variant' => $v, 'ai_model' => $model, 'text' => mb_substr($problem, 0, 4000)], 'ai_tasks', (int)$t['id']); // as ai_tasks: the audit leaves out private tasks
        }
        unset($answer['platform_problems']);
        $said = trim((string)($answer['summary'] ?? ''));
        // A check must give each item of its batch a verdict ("unreadable" when the source could not be read). One that gives none,
        // as when the model could not read its task, did nothing: refused, so that the task is tried again and its items are not
        // counted as checked.
        foreach (['source_check_batch' => [AiTaskController::batchFacts($t), 'checks'], 'rewrite_check' => [AiTaskController::batchItems($t), 'checks']] as $variant => [$items, $list]) {
            if ($v === $variant && $items && !($answer[$list] ?? [])) throw new HttpError(422, 'The answer checks none of the items of its batch: nothing was recorded, and the task will be tried again. ' . mb_substr($said, 0, 300));
        }
        switch ($v) {
            case 'ask':
                if (trim((string)$answer['reply']) === '') throw new HttpError(422, 'The answer has no reply.');
                return ['summary' => $said, 'reply_text' => (string)$answer['reply']];
            case 'instruct':
                return Instructions::apply($t, $answer, $model, $seconds);
            case 'notation_rephrase':
                // Written for the revision and the notation of when it was taken: a fact edited since is not given an old rewrite.
                $snap = json_decode((string)($t['snapshot_json'] ?? ''), true) ?: [];
                if (isset($snap['facts']) && !AiTaskController::batchFacts($t)) {
                    return ['summary' => trim("The fact was edited or removed since: this rewrite of its earlier text is not kept. $said"), 'fact_ids' => []];
                }
                $fid = NotationController::rephraseFact(Request::internal(['ai_model' => $model, 'generation_seconds' => $seconds, 'unchanged' => (bool)$answer['unchanged'],
                    'local_notation' => $answer['local_notation'], 'title' => $answer['title'], 'intuition_text' => $answer['intuition'], 'statement_text' => $answer['statement'], 'proof_text' => (string)($answer['proof'] ?? ''), 'uses' => $answer['uses'], 'doubt_text' => (string)$answer['doubt']], ['id' => (int)$t['source_id']]), $snap['hash'] ?? null);
                $done = $answer['unchanged'] ? "Already in the project's notation." : "Written again in the project's notation.";
                return ['summary' => trim("$done $said"), 'fact_ids' => [$fid]];
            case 'notation_propose':
                $created = 0; $known = 0;
                foreach (array_slice($answer['entries'], 0, 30) as $e) {
                    $body = ['symbol' => $e['symbol'], 'meaning_text' => $e['meaning'], 'note_text' => (string)($e['note'] ?? ''), 'variants' => $e['variants'], 'params' => $e['params'] ?? [], 'ai_model' => $model];
                    if ($e['definition_fact_id']) $body['definition_fact_id'] = $e['definition_fact_id'];
                    if ($e['facts']) $body['facts'] = array_slice($e['facts'], 0, 200);
                    try { NotationController::propose(Request::internal($body, ['id' => $pid])); $created++; }
                    catch (HttpError $err) { if (!in_array($err->status, [409, 422], true)) throw $err; $known++; }
                }
                $n = $created === 1 ? 'y' : 'ies';
                return ['summary' => trim("$created notation entr$n proposed" . ($known ? ", $known set aside (already there or invalid)" : '') . ". $said")];
            case 'consolidate':
                $items = [];
                foreach (array_slice($answer['suggestions'], 0, 200) as $x) {
                    $items[] = array_filter(['kind' => $x['kind'], 'fact' => $x['fact'], 'other_fact' => $x['other_fact'], 'new_kind' => $x['new_kind'], 'title' => $x['title'],
                        'topics' => array_slice($x['topics'], 0, 8), 'ref' => $x['ref'], 'statement' => $x['statement'], 'notation' => $x['notation'] ?? null, 'question' => $x['question'] ?? null, 'answer' => $x['answer'] ?? null, 'reason' => $x['reason'], 'confidence' => $x['confidence']], fn($y) => $y !== null && $y !== []);
                }
                $r = ConsolidationController::store($pid, $items, $model, Provenance::stamp($model, $seconds), (int)$t['id']);
                $a = count($r['applied']); $c = count($r['created']) - $a; $s = count($r['skipped']);
                $done = ($a ? "$a change" . ($a === 1 ? '' : 's') . ' applied at once, ' : '') . "$c change" . ($c === 1 ? '' : 's') . ' proposed';
                return ['summary' => trim($done . ($s ? ", $s set aside (already proposed, rejected, undone or invalid)" : '') . ". $said")];
            case 'source_check':
                return self::recordSourceCheck($t, $answer, $model, $seconds);
            case 'notation_rephrase_batch':
                $mine = array_flip(AiTaskController::batchFacts($t)); $ids = []; $same = 0; $refused = 0;
                $snapNotation = json_decode((string)$t['snapshot_json'], true) ?: []; // the notation each fact was written in
                foreach ($answer['facts'] as $x) {
                    $fid = (int)$x['fact_id'];
                    if (!isset($mine[$fid]) || in_array($fid, $ids, true)) continue; // only the facts of this batch, once each
                    try {
                        NotationController::rephraseFact(Request::internal(['ai_model' => $model, 'generation_seconds' => is_numeric($seconds) ? $seconds / max(1, count($answer['facts'])) : null, 'unchanged' => (bool)$x['unchanged'], 'local_notation' => $x['local_notation'],
                            'title' => $x['title'], 'intuition_text' => $x['intuition'], 'statement_text' => $x['statement'], 'proof_text' => (string)($x['proof'] ?? ''), 'uses' => $x['uses'], 'doubt_text' => (string)($x['doubt'] ?? '')], ['id' => $fid]), $snapNotation['hashes'][$fid] ?? $snapNotation['hash'] ?? null);
                        $ids[] = $fid; if ($x['unchanged']) $same++;
                    } catch (HttpError) { $refused++; }
                }
                $n = count($ids);
                return ['summary' => trim("$n fact" . ($n === 1 ? '' : 's') . ' written in the project notation' . ($same ? " ($same already were)" : '') . ($refused ? ", $refused refused" : '') . ". $said"), 'fact_ids' => $ids];
            case 'rewrite_check':
                $mine = array_flip(AiTaskController::batchItems($t)); $ids = []; $bad = 0;
                $each = is_numeric($seconds) ? $seconds / max(1, count($answer['checks'])) : null;
                foreach ($answer['checks'] as $c) {
                    $xid = (int)$c['rewrite_id'];
                    if (!isset($mine[$xid]) || in_array($xid, $ids, true)) continue; // only the rewrites of this batch, once each
                    if (!NotationController::aiCheck($xid, $c['verdict'], (string)$c['note'], $model, $each)) continue;
                    $ids[] = $xid; if ($c['verdict'] === 'unfaithful') $bad++;
                }
                $n = count($ids);
                $facts = $ids ? array_map('intval', array_column(Db::all('SELECT DISTINCT fact_id FROM fact_rephrasings WHERE id IN ' . Db::in($ids)[0], Db::in($ids)[1]), 'fact_id')) : [];
                return ['summary' => trim("$n rewrite" . ($n === 1 ? '' : 's') . ' checked' . ($bad ? ", $bad found unfaithful" : ($n ? ', all faithful' : '')) . ". $said"), 'fact_ids' => $facts];
            case 'consolidate_notation':
                // Only the symbols of this batch, once each. Adopt and local go through the consolidation, applied on their own when the
                // project allows it, and undone like its other changes; "same" records a spelling of an existing entry.
                $mine = array_flip(json_decode((string)$t['snapshot_json'], true)['symbols'] ?? []);
                // An answer names a symbol as it likes: "F full-matches X" for the listed "F$ full-matches $X". Matched whatever the
                // dollars, so that a decision is never dropped because the model tidied the spelling.
                $loose = [];
                foreach (array_keys($mine) as $key) $loose[NotationController::looseKey((string)$key)] = (string)$key;
                $items = []; $same = 0; $seen = []; $symbols = []; $grouped = []; $usedBy = null;
                $wordings = null;
                $settles = []; // for each item: [notion key, class number] of the group of wordings it settles
                foreach ($answer['decisions'] as $d) {
                    $k = NotationController::notionKey((string)$d['symbol']);
                    if (!isset($mine[$k])) $k = $loose[NotationController::looseKey((string)$d['symbol'])] ?? $k;
                    // One decision per symbol, or one per group of wordings: a symbol whose wordings are several meanings that each
                    // matter gets a decision for each, naming its group in "class".
                    $class = is_int($d['class'] ?? null) && $d['class'] > 0 ? $d['class'] : null;
                    if (!isset($mine[$k]) || isset($seen["$k#" . ($class ?? 0)])) continue;
                    $seen["$k#" . ($class ?? 0)] = true; $symbols[$k] = true;
                    // Which wordings agree and which differ, over the wordings the sweep was shown, for people to see: from the first
                    // decision of the symbol that gives them. Numbers name the wordings as the task showed them, recorded when it was taken.
                    if (!empty($d['classes']) && !isset($grouped[$k])) {
                        $wordings ??= array_map(fn($keys) => array_map(fn($key) => ['key' => (string)$key], (array)$keys), json_decode((string)$t['snapshot_json'], true)['wordings'] ?? []);
                        if (isset($wordings[$k])) { NotationController::recordClasses($pid, $k, $wordings[$k], $d['classes'], $d['entry'] && !$class ? (int)$d['entry'] : null, (string)$model, (int)$t['id']); $grouped[$k] = true; }
                    }
                    if ($d['action'] === 'same') {
                        if ($d['entry'] && NotationController::addSpelling($pid, (int)$d['entry'], (string)$d['symbol'], (string)($d['meaning'] ?? ''), (string)$d['reason'])) $same++;
                        if ($d['entry'] && $class) NotationController::linkClass($pid, $k, $class, (int)$d['entry']);
                        continue;
                    }
                    $fact = $d['fact'] ?: ($d['entry'] ? Db::value('SELECT definition_fact_id FROM notations WHERE id = ? AND project_id = ?', [(int)$d['entry'], $pid]) : null);
                    $fact = $fact ?: ($d['entry'] ? (json_decode((string)Db::value('SELECT facts_json FROM notations WHERE id = ? AND project_id = ?', [(int)$d['entry'], $pid]), true) ?: [null])[0] : null);
                    // Else a fact that defines the symbol.
                    if (!$fact) { $usedBy ??= array_column(array_map(fn($x) => [NotationController::notionKey($x['symbol']), $x['meanings'][0]['facts'][0] ?? null], NotationController::shared($pid, 2, 1000)), 1, 0); $fact = $usedBy[$k] ?? null; }
                    if ($d['action'] === 'reject' && !$d['entry']) continue; // only a proposed entry is rejected
                    // A proposed entry, settled by its id.
                    if ($d['entry'] && $fact && Db::value("SELECT 1 FROM notations WHERE id = ? AND project_id = ? AND status = 'proposed'", [(int)$d['entry'], $pid])) {
                        if ($class) NotationController::linkClass($pid, $k, $class, (int)$d['entry']);
                        $items[] = ['kind' => 'notation', 'fact' => (string)$fact, 'reason' => $d['reason'] ?: 'Settles a proposed entry.', 'confidence' => 'medium',
                            'notation' => ['action' => $d['action'], 'entry' => (int)$d['entry'], 'symbol' => null, 'meaning' => null, 'note' => null, 'variants' => [], 'params' => $d['params'] ?? []]];
                        continue;
                    }
                    if (!$fact || trim((string)$d['meaning']) === '') continue;
                    $symbol = trim((string)($d['project_symbol'] ?: $d['symbol']));
                    // The facts' own spelling stays that entry's, when the project writes it otherwise: semigroup and semigroup (\beta\mathbb N).
                    $variants = $d['variants'];
                    if (NotationController::notionKey($symbol) !== $k && !array_filter($variants, fn($v) => NotationController::notionKey((string)$v['symbol']) === $k)) {
                        $variants[] = ['symbol' => (string)$d['symbol'], 'meaning' => 'as the facts write it', 'where' => 'facts of the project', 'relation' => 'instance'];
                    }
                    $settles[count($items)] = $class ? [$k, $class] : null;
                    $items[] = ['kind' => 'notation', 'fact' => (string)$fact, 'reason' => $d['reason'] ?: 'Settles a symbol several facts define.', 'confidence' => 'medium',
                        'notation' => ['action' => $d['action'], 'entry' => null, 'symbol' => $symbol, 'meaning' => $d['meaning'], 'note' => (string)($d['note'] ?? ''), 'variants' => $variants, 'params' => $d['params'] ?? []]];
                }
                $r = $items ? ConsolidationController::store($pid, $items, $model, Provenance::stamp($model, $seconds), (int)$t['id']) : ['applied' => [], 'created' => [], 'skipped' => []];
                // A group settled by a new entry points at it once the entry exists: applied at once, or when people accept it.
                $skipped = array_flip(array_column($r['skipped'] ?? [], 'index'));
                $sids = $r['created'];
                foreach (array_keys($items) as $i) {
                    if (isset($skipped[$i])) continue;
                    $sid = array_shift($sids);
                    if (!($settles[$i] ?? null) || !$sid) continue;
                    $nid = Db::value('SELECT id FROM notations WHERE auto_suggestion_id = ?', [$sid]);
                    if ($nid) NotationController::linkClass($pid, $settles[$i][0], $settles[$i][1], (int)$nid);
                }
                $a = count($r['applied']); $c = count($r['created']) - $a;
                $done = implode(', ', array_filter([$a ? "$a settled" : '', $c ? "$c proposed to people" : '', $same ? "$same recorded as spellings of an entry" : '']));
                // The types of the entries of this batch that had none: they say what each entry applies to, and change nothing else.
                $typed = NotationController::typeEntries($pid, json_decode((string)$t['snapshot_json'], true)['types'] ?? [], $answer['types'] ?? []);
                $read = count($symbols) . ' symbol' . (count($symbols) === 1 ? '' : 's') . ' read' . ($done ? " ($done)" : '');
                return ['summary' => trim($read . ($typed ? "; $typed entr" . ($typed === 1 ? 'y' : 'ies') . ' typed' : '') . ". $said"), 'suggestion_ids' => $r['created']];
            case 'statement_fix':
            case 'fix_check':
                $r = $v === 'statement_fix' ? StatementFix::applyRevisions($t, $answer['corrections'], $model, $seconds) : StatementFix::applyChecks($t, $answer['checks'], $model, $seconds);
                return ['summary' => trim($r['summary'] . ' ' . $said)] + $r;
            case 'relink':
            case 'relink_check':
                $r = $v === 'relink' ? Relink::applyReadings($t, $answer['relinks'], $model) : Relink::applyChecks($t, $answer['checks'], $model, $seconds);
                return ['summary' => trim($r['summary'] . ' ' . $said)] + $r;
            case 'proof_repair':
            case 'repair_check':
                $r = $v === 'proof_repair' ? ProofRepair::applyRepairs($t, $answer['repairs'], $model, $seconds) : ProofRepair::applyChecks($t, $answer['checks'], $model, $seconds);
                return ['summary' => trim($r['summary'] . ' ' . $said)] + $r;
            case 'proof_review':
                // Only the facts of this batch, once each, at the revision it read. A model never reviews what it wrote: that one is skipped.
                $mine = array_flip(AiTaskController::batchFacts($t)); $ids = []; $by = ['correct' => 0, 'gap' => 0, 'incorrect' => 0]; $refused = 0;
                $snap = json_decode((string)($t['snapshot_json'] ?? ''), true) ?: [];
                $paper = !empty($snap['paper']) ? array_flip(array_map('intval', $snap['with_paper'] ?? [])) : [];
                $each = is_numeric($seconds) ? $seconds / max(1, count($answer['reviews'])) : null;
                foreach ($answer['reviews'] as $v) {
                    $fid = (int)$v['fact_id'];
                    if (!isset($mine[$fid]) || in_array($fid, $ids, true)) continue;
                    $text = trim((string)$v['explanation']) ?: ($v['verdict'] === 'correct' ? 'No issue found.' : '');
                    if ($text === '') continue;
                    // Reviewed with the paper it was taken from (Sweeps::reviewBatch): this review replaces those made without it.
                    try { FactController::recordReview(Request::internal(['verdict' => $v['verdict'], 'body_text' => $text, 'ai_model' => $model, 'generation_seconds' => $each, 'with_source' => isset($paper[$fid])], ['id' => $fid])); }
                    catch (HttpError $e) { if (!in_array($e->status, [403, 409, 422], true)) throw $e; $refused++; continue; }
                    $ids[] = $fid; $by[$v['verdict']]++;
                }
                $n = count($ids);
                $what = implode(', ', array_filter([$by['correct'] ? "{$by['correct']} correct" : '', $by['gap'] ? "{$by['gap']} with a gap" : '', $by['incorrect'] ? "{$by['incorrect']} with an error" : '', $refused ? "$refused this model wrote" : '']));
                return ['summary' => trim("$n proof" . ($n === 1 ? '' : 's') . ' reviewed' . ($what ? " ($what)" : '') . ". $said"), 'fact_ids' => $ids];
            case 'second_reading':
                $mine = array_flip(AiTaskController::batchItems($t)); $ids = []; $by = ['applied' => 0, 'dropped' => 0, 'unsure' => 0, 'failed' => 0];
                foreach ($answer['decisions'] as $d) {
                    $sid = (int)$d['suggestion_id'];
                    if (!isset($mine[$sid]) || in_array($sid, $ids, true)) continue;
                    $out = ConsolidationController::second($sid, $d['verdict'], (string)$d['reason'], $model);
                    if ($out === null) continue;
                    $ids[] = $sid; $by[$out]++;
                }
                $what = implode(', ', array_filter([$by['applied'] ? "{$by['applied']} applied" : '', $by['dropped'] ? "{$by['dropped']} dropped" : '',
                    $by['unsure'] ? "{$by['unsure']} left to people" : '', $by['failed'] ? "{$by['failed']} could not be applied" : '']));
                $n = count($ids);
                return ['summary' => trim("$n proposal" . ($n === 1 ? '' : 's') . ' read again' . ($what ? " ($what)" : '') . ". $said"), 'suggestion_ids' => $ids];
            case 'source_check_batch':
                $ids = []; $by = ['confirmed' => 0, 'derived' => 0, 'differs' => 0, 'not_found' => 0, 'secondhand' => 0, 'unreadable' => 0];
                $mine = array_flip(AiTaskController::batchFacts($t));
                $had = AiTaskController::sourceCheckDocument($t) ? 1 : 0; // the batch had the text of its source, or not
                foreach ($answer['checks'] as $c) {
                    $fid = (int)$c['fact_id'];
                    if (!isset($mine[$fid]) || in_array($fid, $ids, true)) continue; // only the results of this batch, once each
                    try { $done = self::recordSourceCheck(['source_id' => $fid, 'had_source' => $had] + $t, $c + ['summary' => ''], $model, $seconds); }
                    catch (HttpError $e) { if ($e->status !== 409) throw $e; continue; } // deleted meanwhile: the others still count
                    $ids[] = $fid; $by[$done['verdict'] ?? $c['verdict']]++;
                }
                $n = count($ids);
                $what = implode(', ', array_filter([$by['confirmed'] ? "{$by['confirmed']} confirmed" : '', $by['derived'] ? "{$by['derived']} proved from what the source states" : '', $by['differs'] ? "{$by['differs']} differ" : '', $by['not_found'] ? "{$by['not_found']} not found" : '', $by['secondhand'] ? "{$by['secondhand']} only from what others say of the source" : '', $by['unreadable'] ? "{$by['unreadable']} with a source it could not read" : '']));
                return ['summary' => trim("$n cited result" . ($n === 1 ? '' : 's') . ' checked' . ($what ? " ($what)" : '') . ". $said"), 'fact_ids' => $ids];
        }
        throw new HttpError(422, 'Unknown procedure.');
    }

    /** What the AI found in the source of a cited result. It stays evidence: only a person accepts a cited result. */
    private static function recordSourceCheck(array $t, array $answer, ?string $model, mixed $seconds): array
    {
        $fid = (int)$t['source_id'];
        $f = Db::one('SELECT id, project_id, current_revision, label FROM facts WHERE id = ? AND deleted_at IS NULL', [$fid]);
        if (!$f || (int)$f['project_id'] !== (int)$t['project_id']) throw new HttpError(409, 'This fact is no longer in the database.');
        $text = trim((string)$answer['explanation']);
        if (trim((string)$answer['where']) !== '') $text .= "\n\nWhere: " . trim((string)$answer['where']);
        Db::insert('fact_source_checks', Provenance::stamp($model, $seconds) + ['fact_id' => $fid, 'revision_no' => (int)$f['current_revision'], 'verdict' => $answer['verdict'],
            'body_html' => $text !== '' ? Sanitizer::clean(Sanitizer::textToHtml($text, (int)$f['project_id']))['html'] : null, 'ai_model' => $model,
            'checked_by' => Auth::id(), 'task_id' => (int)$t['id'], 'created_at' => Db::now(), 'doubt_text' => mb_substr(trim((string)($answer['doubt'] ?? '')), 0, 2000) ?: null,
            // Whether the AI had the text of the source: a check made blind is made again once the source can be read.
            'had_source' => $t['had_source'] ?? (isset($t['kind']) && AiTaskController::sourceCheckDocument($t) ? 1 : 0),
            'read_source' => ($s = AiTaskController::checkSource($fid)) && ($t['had_source'] ?? 1) ? $s[0] . ':' . $s[1] : null]);
        Activity::touch((int)$f['project_id'], 'fact', $fid, 'updated');
        if ($answer['verdict'] === 'derived') return self::derived($t, $f, $answer, $model, $seconds);
        $said = ['confirmed' => 'The source states it', 'differs' => 'The source states something different', 'not_found' => 'The result was not found in the source', 'secondhand' => 'Others say the source states it; the source itself was not read', 'unreadable' => 'The source could not be read'][$answer['verdict']];
        return ['summary' => trim("$said. " . trim((string)$answer['summary'])), 'fact_ids' => [$fid]];
    }

    /**
     * The source states a result close to the cited one, and the check proved the cited one from it ("derived"). What the source states
     * becomes a cited result of its own, with the same source, which another model checks against it; the bridge becomes a proof of the
     * cited result relying on it, which an independent review then checks like any proof. Without a statement or a bridge, the answer
     * counts as "differs": nothing is made of a bridge that is not there.
     */
    private static function derived(array $t, array $f, array $a, ?string $model, mixed $seconds): array
    {
        $pid = (int)$f['project_id']; $fid = (int)$f['id'];
        $stated = trim((string)($a['stated'] ?? '')); $bridge = trim((string)($a['bridge'] ?? ''));
        if ($stated === '' || $bridge === '') {
            Db::run("UPDATE fact_source_checks SET verdict = 'differs' WHERE fact_id = ? AND task_id = ? AND verdict = 'derived'", [$fid, $t['id']]);
            return ['summary' => 'The source states something different (no complete bridge was given).', 'fact_ids' => [$fid], 'verdict' => 'differs'];
        }
        $orig = Db::one('SELECT f.title, f.kind, f.ai_model FROM facts f WHERE f.id = ?', [$fid]);
        $src = AiTaskController::checkSource($fid);
        $first = Db::one("SELECT source_type, source_id, page FROM fact_sources WHERE fact_id = ? AND revision_no = ? AND covers <> 'context' ORDER BY id LIMIT 1", [$fid, $f['current_revision']]);
        // A page is required in a file: the one "where" names ("p. 4", "page 4"), else the page the cited result was found on.
        $page = preg_match('/\b(?:p\.|pp\.|page)\s*(\d+)/i', (string)($a['where'] ?? ''), $m) ? (int)$m[1] : (int)($first['page'] ?? 0);
        $quote = mb_substr(trim((string)($a['quote'] ?? '')) ?: $stated, 0, 2000);
        $one = fn(string $type, int $id) => ['type' => $type, 'id' => $id, 'quote' => $quote, 'covers' => 'statement'] + ($page > 0 ? ['page' => $page] : []);
        $sources = $src ? [$one($src[0], $src[1])] : ($first ? [$one((string)$first['source_type'], (int)$first['source_id'])] : []);
        if (!$sources) {
            Db::run("UPDATE fact_source_checks SET verdict = 'differs' WHERE fact_id = ? AND task_id = ? AND verdict = 'derived'", [$fid, $t['id']]);
            return ['summary' => 'The source states something different; with no source to cite, its statement was not recorded.', 'fact_ids' => [$fid], 'verdict' => 'differs'];
        }
        // Its own title, what the source states; without one, named after the result it was found for.
        $title = mb_substr(trim((string)($a['stated_title'] ?? '')) ?: 'What its source states, behind ' . preg_replace('/\s*\([^()]*\)\s*$/', '', (string)$orig['title']), 0, 255);
        // Regression: a statement the platform refused (no page in a file) failed the whole batch, the other checks with it. It counts
        // as "differs" instead, with the reason, and the other checks of the batch stand.
        try { $new = FactController::createForAi($pid, ['title' => $title, 'kind' => in_array($orig['kind'], ['theorem', 'proposition', 'lemma', 'corollary'], true) ? $orig['kind'] : 'lemma',
            'labels' => ['conclusion'], 'method' => 'extracted', 'statement_text' => $stated, 'proof_text' => '', 'sources' => $sources, 'ai_model' => $model, 'tool' => 'source_check',
            'notes' => "What the source states, from which {$f['label']} follows"]); }
        catch (HttpError $e) {
            Db::run("UPDATE fact_source_checks SET verdict = 'differs' WHERE fact_id = ? AND task_id = ? AND verdict = 'derived'", [$fid, $t['id']]);
            return ['summary' => 'The source states a close result, but it could not be recorded: ' . $e->getMessage(), 'fact_ids' => [$fid], 'verdict' => 'differs'];
        }
        $now = Db::now();
        $html = Sanitizer::clean(Sanitizer::textToHtml("From @{fact:$new}, which its source states.

" . $bridge, $pid))['html'];
        $proof = Db::insert('fact_proofs', Provenance::stamp($model, $seconds) + ['fact_id' => $fid, 'revision_no' => (int)$f['current_revision'], 'author_id' => Auth::id(), 'author_kind' => 'agent',
            'ai_model' => $model, 'body_html' => $html, 'created_at' => $now, 'updated_at' => $now]);
        if (!Db::value('SELECT 1 FROM fact_deps WHERE fact_id = ? AND depends_on_id = ?', [$fid, $new])) Db::insert('fact_deps', ['fact_id' => $fid, 'depends_on_id' => $new]);
        Activity::touch($pid, 'fact', $fid, 'proof', $proof);
        return ['summary' => "The source states a close result, recorded as @{fact:$new}; a proof of {$f['label']} from it was added, for an independent review.", 'fact_ids' => [$fid, $new]];
    }

    /** Why a value does not follow a JSON schema (the subset the procedures use), or null. */
    public static function mismatch(mixed $schema, mixed $v, string $at): ?string
    {
        $schema = (array)$schema;
        $types = (array)($schema['type'] ?? []);
        $type = match (true) {
            $v === null => 'null', is_bool($v) => 'boolean', is_int($v) => 'integer', is_float($v) => 'number', is_string($v) => 'string',
            is_array($v) && array_is_list($v) && ($v !== [] || !in_array('object', $types, true)) => 'array', is_array($v) => 'object', default => 'unknown',
        };
        if ($types && !in_array($type, $types, true) && !($type === 'integer' && in_array('number', $types, true))) return "$at must be " . implode(' or ', $types);
        if (isset($schema['enum']) && !in_array($v, $schema['enum'], true)) return "$at has an unexpected value";
        if ($type === 'object') {
            $props = (array)($schema['properties'] ?? []);
            foreach ((array)($schema['required'] ?? []) as $k) if (!array_key_exists($k, $v)) return "$at.$k is missing";
            foreach ($v as $k => $x) {
                if (!isset($props[$k])) { if (($schema['additionalProperties'] ?? true) === false) return "$at.$k is not expected"; continue; }
                if ($why = self::mismatch($props[$k], $x, "$at.$k")) return $why;
            }
        }
        if ($type === 'array' && isset($schema['items'])) foreach ($v as $i => $x) if ($why = self::mismatch($schema['items'], $x, "{$at}[$i]")) return $why;
        return null;
    }
}
