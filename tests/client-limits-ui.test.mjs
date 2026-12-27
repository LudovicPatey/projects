// The switches of the Work page of the client keep every kind of work.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const source = fs.readFileSync('client/oq.py', 'utf8');
const KINDS = JSON.parse(source.match(/^KINDS = (\[.*\])$/m)[1]);
const handler = source.match(/if\(t\.dataset\.k\)\{(draft\.kinds=.*?)\}if\(t\.dataset\.r&&R\)/)[1];
const toggle = (checked, changed) => {
  const boxes = KINDS.map((k) => ({ checked: k === changed ? !checked.includes(k) : checked.includes(k), dataset: { k }, blur() {} }));
  const draft = { kinds: [...checked] };
  new Function('t', 'draft', 'document', 'render', handler)(boxes.find((b) => b.dataset.k === changed), draft, { querySelectorAll: () => boxes }, () => {});
  return draft.kinds;
};

test('every kind of background work has a checkbox', () => {
  for (const k of KINDS.filter(k => k !== 'derive')) assert.ok(source.includes(`['${k}','`), k);
  assert.doesNotMatch(source, /Prove new facts without asking/);
});

test('changing one checkbox keeps review and Lean', () => {
  assert.deepEqual(toggle(['extract', 'ask', 'bib', 'review', 'lean'], 'bib'), ['extract', 'ask', 'review', 'lean']);
  assert.deepEqual(toggle(['extract', 'review'], 'lean'), ['extract', 'review', 'lean']);
  assert.deepEqual(toggle(['extract', 'review', 'lean'], 'review'), ['extract', 'lean']);
});

// Each AI's tab of the Work page shows its own models only, and names what "Automatic" means for it.
const grab = (name) => source.match(new RegExp(`^const ${name}=.*;$`, 'm'))[0];
const labels = new Function('S', `${grab('toolName')}\n${grab('short')}\n${grab('autoLabel')}\nreturn autoLabel;`);

test('"Automatic" names the model it stands for, for Claude and for ChatGPT', () => {
  const S = { models: { auto: { claude: { review: 'opus' }, codex: {} }, codex_auto: 'gpt-6-astra',
    suggest: { claude: [{ id: 'opus', label: 'Opus (latest)' }], codex: [{ id: 'gpt-6-astra', label: 'GPT-6-Astra' }] } } };
  const autoLabel = labels(S);
  assert.equal(autoLabel('claude', 'review'), 'Automatic · Opus');
  assert.equal(autoLabel('codex', 'review'), 'Automatic · GPT-6-Astra', 'the model set for ChatGPT, not "your default"');
  S.models.codex_auto = null;
  assert.equal(autoLabel('codex', 'extract'), 'Automatic · your ChatGPT default');
});

// Asked on 10 December 2026: the Work page named Claude models only "Fable", "Opus"..., aliases that follow each release, so a member
// could not tell which version runs. Each family now names the version its alias runs now. Fixed versions are not offered, since one
// would stay behind when a newer one comes out (asked the same day); one saved earlier is named, and marked when it is older.
const loadClient = async (prefs, code) => {
  const { spawnSync } = await import('node:child_process');
  const os = await import('node:os'); const path = await import('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-versions-'));
  fs.writeFileSync(path.join(home, 'prefs.json'), JSON.stringify(prefs));
  const r = spawnSync('python3', ['-c', `import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oq", "client/oq.py"); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.claude_code_version = lambda: ()  # whichever Claude Code this computer has
oq.codex_models = lambda wait=False: [{"id": "gpt-6.2-astra", "label": "GPT-6.2-Astra", "default": True}, {"id": "gpt-6.1-sol", "label": "GPT-6.1-Sol", "default": False}]
${code}`], { encoding: 'utf8', env: { ...process.env, OQ_CONFIG_DIR: home, HOME: home } });
  fs.rmSync(home, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test('Claude models name the version each alias runs now, and an older fixed version says so', async () => {
  const old = Date.now() / 1000 - 5 * 86400; // an alias seen days ago still names its version
  const prefs = { model_aliases: { fable: { id: 'claude-fable-5-3', at: old } }, models: { claude: { consolidate: 'claude-opus-5', review: 'claude-fable-5-3' } } };
  const m = await loadClient(prefs, 'print(json.dumps(oq.models_public()))');
  const list = m.suggest.claude;
  assert.deepEqual(list.map((x) => [x.id, x.label]), [['auto', 'Automatic'], ['fable', 'Fable, newest (now 5.3)'], ['opus', 'Opus, newest (now 5.6)'],
    ['sonnet', 'Sonnet, newest (now 5.6)'], ['haiku', 'Haiku, newest (now 5.5)']], 'no fixed version is offered');
  assert.deepEqual(m.names, { 'claude-opus-5': 'Opus 5, an older version (newest: 5.6)', 'claude-fable-5-3': 'Fable 5.3, this version only' });
  const S = { models: { ...m, auto: { claude: { review: 'opus' }, codex: {} }, codex_auto: null } };
  assert.equal(labels(S)('claude', 'review'), 'Automatic · Opus 5.6');
  const pick = new Function('S', 'MO', 'e', `${grab('toolName')}\n${grab('short')}\n${grab('autoLabel')}\nconst sameModel=${source.match(/^const sameModel=(.*;)$/m)[1]}\n${grab('optsHtml')}\n${grab('pickModel')}\nreturn pickModel;`)(S, {}, (x) => String(x));
  const html = pick('consolidate', 'claude-opus-5', list, 'claude', false);
  assert.match(html, /<option value="claude-opus-5" selected>Opus 5, an older version \(newest: 5\.6\)<\/option><option value="__other" >Other model…<\/option><\/select>$/);
  assert.match(html, /<option value="opus" >Opus, newest \(now 5\.6\)<\/option>/);
});

test('Work offers its own AI’s models and leaves prover models to the proof search form', () => {
  assert.match(source, /workRow=\(k,l,d,p\)=>.*pickModel\(k,mv\(p,k\),S\.models\.suggest\[p\]/, 'work rows: the tab’s list');
  assert.match(source, /x\.runnable\?pickModel\(x\.id,mv\(p,x\.id\),S\.models\.suggest\[p\]/, 'platform procedures: the tab’s list');
  assert.doesNotMatch(source.slice(source.indexOf('const work='), source.indexOf('const PRESETS=')), /proofModels|danusRow/);
  assert.match(source, /<summary>Advanced: models, agents, time and limits[^\n]*<\/summary>\$\{proofModels\(\)\}/, 'the models are under Advanced');
  assert.match(source, /Here only the models that check its work are used/, 'the other AI’s tab says which rows it serves');
});

test('a section the user opens stays open: the page is drawn again every few seconds', () => {
  const sections = source.match(/<details[^>]*>/g) || [];
  assert.ok(sections.length, 'the Limits page has its Advanced section');
  for (const d of sections) assert.match(d, /data-keep=[\w-]+ \$\{OPEN\.has\('[\w-]+'\)\?'open':''\}/, `remembered: ${d}`);
  assert.match(source, /document\.addEventListener\('toggle',ev=>\{const d=ev\.target;if\(d\?\.dataset\?\.keep\)/);
});

// Stop lets the task under way finish: the page says so at once, with the button disabled, instead of seeming to ignore the click.
test('Stop shows "Stopping" until the task under way is done', () => {
  const hero = source.match(/^const hero=\(\)=>\{[\s\S]*?^ return`<section class="panel hero"><span class=dot><\/span><div><b>Not running[^\n]*$/m)[0];
  const draw = (S) => new Function('S', 'e', 'toolName', 'when', `const working=()=>S.working||[]; const chatMarkdown=(x)=>String(x).replace(/\\$([^$]+)\\$/g,'<math>$1</math>');\n${source.match(/^const nowLine=.*$/m)[0]}\n${hero}\nreturn hero();`)(S, (x) => String(x), (x) => x, (x) => x);
  const busy = draw({ connected: true, limits: { agents: 1 }, running: true, allowed: true, stopping: true, provider: 'claude' });
  assert.match(busy, /<b>Stopping<\/b>/); assert.match(busy, /<button class=btn disabled[^>]*>Stopping…<\/button>/); assert.match(busy, /task under way finishes first/);
  assert.match(draw({ connected: true, limits: { agents: 1 }, running: true, allowed: true, stopping: false, provider: 'claude' }), /data-a=stop title="[^"]*finishes first[^"]*">Stop</);
  assert.match(source, /if\(x==='stop'\)\{S\.stopping=true;render\(\);call\('\/api\/stop'\)\}/, 'the click shows it before the client answers');
  assert.match(source, /"stopping": self\.running\(\) and self\.stop_flag\.is_set\(\)/);
});

// Home says what the computer does now: the task under way, with its project and time, and the tasks it finished, with their outcome.
test('Home shows the task under way and the recent work', () => {
  const hero = source.match(/^const hero=\(\)=>\{[\s\S]*?^ return`<section class="panel hero"><span class=dot><\/span><div><b>Not running[^\n]*$/m)[0];
  const draw = (S) => new Function('S', 'e', 'toolName', 'when', `const working=()=>S.working||[]; const chatMarkdown=(x)=>String(x).replace(/\\$([^$]+)\\$/g,'<math>$1</math>');\n${source.match(/^const nowLine=.*$/m)[0]}\n${hero}\nreturn hero();`)(S, (x) => String(x), (x) => x, (x) => x);
  const base = { connected: true, limits: { agents: 1 }, running: true, allowed: true, stopping: false, provider: 'claude', projects: [{ id: 4, title: 'Graphs' }] };
  const busy = draw({ ...base, working: [{ agent: 1, kind: 'Extract facts', subject: 'A paper', project_id: 4, model: 'opus', started: Date.now() / 1000 - 300 }] });
  assert.match(busy, /<small>Now<\/small><b[^>]*>Extract facts: A paper<\/b><span>Graphs · for 5 min · opus<\/span>/);
  // The title of a task showed its formulas as raw dollars (seen on 24 December 2026 while testing several agents).
  assert.match(draw({ ...base, working: [{ agent: 1, kind: 'Project notation', subject: 'the graph $G$', project_id: 4, started: 0 }] }), /the graph <math>G<\/math><\/b>/);
  const three = draw({ ...base, limits: { agents: 3 }, working: [1, 2].map((agent) => ({ agent, kind: 'Extract facts', project_id: 4, started: 0 })) });
  assert.match(three, /2 of 3 agents have a task/); assert.match(three, /<small>Agent 1<\/small>[^]*<small>Agent 2<\/small>/);
  assert.doesNotMatch(draw({ ...base, working: [] }), /class=now/);
  assert.match(draw({ ...base, working: [] }), /Between tasks/);
  assert.match(source, /"working": \[dict\(v\) for _, v in sorted\(NOW\.copy\(\)\.items\(\)\)\] if self\.running\(\) else \[\], [^\n]*"recent": list\(RECENT\)\[-12:\]\[::-1\]/);
  assert.match(source, /RECENT\.append\(\{\*\*now, "outcome": outcome/);
  for (const o of ['done', 'failed', 'released']) assert.match(source.match(/^const OUT=.*$/m)[0], new RegExp(`${o}:\\[`));
});

// Regression: on a phone, a row with several buttons ("Remove the prover") made the whole window wider than the screen.
test('rows of the app wrap at phone width', () => {
  assert.match(source, /@media\(max-width:680px\)\{[^}]*\}?[^@]*\.row\{flex-wrap:wrap\}\.row>\.actions\{width:100%\}/);
});

// Regression (3 December 2026, screenshot of a member): on Home, the "Proof search paused until 17:00" line is a panel that is also
// a row, and the row's padding (none at the sides) replaced the panel's: its text and its Open button touched the border.
test('a panel that is also a row keeps the padding of a panel at its sides', () => {
  const css = source.match(/<style>([\s\S]*?)<\/style>/)[1];
  const rules = [...css.matchAll(/(?<=^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const padding = (sel) => rules.filter((r) => r.sel.split(',').map((x) => x.trim()).includes(sel) && /(^|;)padding:/.test(r.body)).map((r) => r.body.match(/(?:^|;)padding:([^;]+)/)[1].trim()).pop();
  assert.ok(source.includes('class="panel row '), 'the Home line of the proof search is a panel and a row');
  const own = padding('.panel.row');
  assert.ok(own, 'a rule for .panel.row, more specific than .row, sets its padding');
  const sides = own.split(/\s+/)[1] ?? own.split(/\s+/)[0];
  assert.notEqual(parseFloat(sides), 0, `sides: ${own}`);
});


// Asked on 15 December 2026: the proof search page had too many blocks with little in each. The run is one card (its state, what it
// produced, the conversation with its main agent and the facts it used); the AI is the form's first question; the models are advanced.
test('the proof search page shows a run as one card and the models under Advanced', () => {
  const card = source.slice(source.indexOf('const runStatus=r=>{'), source.indexOf('// Ready-made settings for a run'));
  for (const part of ['data-a=chat-open', 'consultedPanel(r)', 'of computing', 'data-a=danusstop', "meter('Running time'"]) assert.ok(card.includes(part), part);
  assert.equal((card.match(/<section/g) || []).length, 1, 'one section for the run');
  assert.doesNotMatch(card, /Last run|<h2>This run/);
  assert.ok(card.includes('data-fc-tab=produced'), 'the count of new facts opens the facts it produced');
  const facts = source.slice(source.indexOf('function producedRow('), source.indexOf('const consultedPanel='));
  // Regression: an unquoted empty class swallowed the next attribute, so the tab not shown could not be chosen.
  assert.doesNotMatch(facts, /class=\$\{/, 'attributes with an empty value are quoted');
  for (const part of ["t('produced','Produced'", "t('used','Taken into account'", "group('This run'", 'Earlier runs on this goal', 'built on', 'used by', 'FACT_STATE[f.status]']) assert.ok(facts.includes(part), part);
  const page = source.slice(source.indexOf('const danus=()=>'), source.indexOf('const size=n=>'));
  assert.doesNotMatch(page, /proverPanel|consultedPanel/, 'no separate AI or facts block on the page');
  const form = source.slice(source.indexOf('const runForm=()=>'), source.indexOf('// What to choose for a goal'));
  assert.ok(form.indexOf('proverPanel(S.danus,pb)') < form.indexOf('data-r=project_id'), 'the AI is chosen first');
  assert.ok(form.indexOf('${proofModels()}') > form.indexOf('<details class=adv'), 'models under Advanced');
});

// Asked on 17 December 2026: the lists of facts of a search showed at most 120 facts taken into account, and every fact produced,
// in one long list. Both now come by pages of 25 with a bar to move between them, the page kept when the facts are read again.
test('the facts of a search come by pages, every fact reachable, a search starting at its first page', () => {
  const part = source.slice(source.indexOf('let FC={'), source.indexOf('function usedBody('));
  const env = new Function('S', `const e=(x)=>String(x??'').replace(/[&<>"]/g,(c)=>'&#'+c.charCodeAt(0)+';');const chatMarkdown=(t)=>t;const when=()=>'';const T='t';
${part}
return {FC:()=>FC,set:(d)=>{FC.data=d},consultedRows,producedBody};`)({ url: '' });
  const facts = Array.from({ length: 160 }, (_, i) => ({ id: 1000 + i, title: i % 2 ? 'Lemma on colours' : 'Theorem', shown: 1, usable: true }));
  const produced = Array.from({ length: 60 }, (_, i) => ({ id: 2000 + i, title: 'New fact', status: 'ai_checked' }));
  env.set({ facts, produced });
  const ids = (html) => [...html.matchAll(/<span class=fc-id>(\d+)/g)].map((m) => +m[1]);
  let html = env.consultedRows({});
  assert.deepEqual(ids(html), facts.slice(0, 25).map((f) => f.id));
  assert.match(html, /1–25 of 160 · page 1 of 7/);
  assert.match(html, /data-fc-page="used:0" disabled/, 'no page before the first');
  env.FC().pages.used = 7; html = env.consultedRows({});
  assert.deepEqual(ids(html), facts.slice(150).map((f) => f.id), 'the last facts are reachable');
  assert.match(html, /data-fc-page="used:8" disabled/);
  env.FC().pages.used = 99; assert.match(env.consultedRows({}), /page 7 of 7/, 'a page past the end shows the last one');
  env.FC().q = 'lemma'; env.FC().pages.used = 1; assert.match(env.consultedRows({}), /1–25 of 80 · page 1 of 4/);
  const body = env.producedBody({ facts: produced.slice(0, 30).map((f) => f.id) });
  assert.match(body, /This run <span>30<\/span>[\s\S]*1–25 of 30 · page 1 of 2[\s\S]*Earlier runs on this goal <span>30<\/span>[\s\S]*1–25 of 30/, 'each group of produced facts has its pages');
  env.set({ facts: facts.slice(0, 10), produced: [] }); env.FC().q = '';
  assert.doesNotMatch(env.consultedRows({}), /class=pager/, 'no bar for a single page');
  assert.match(source, /if\(t\.id==='fc-q'\)\{FC\.q=t\.value;FC\.pages\.used=1;/, 'a new search starts at its first page');
  assert.match(source, /class=pager role=navigation/, 'not a <nav>, which the sidebar styles');
  assert.match(source, /\.fc-id\{[^}]*white-space:nowrap/, 'a fact number never breaks in two');
});

// "Find a fact" kept the browser's own look: the fields' rules covered text, number and password boxes, not search boxes.
test('every kind of text box the client uses has the look of its fields', () => {
  const style = source.match(/<style>([\s\S]*?)<\/style>/)[1];
  const base = style.match(/(?:^|})([^{}]*input\[type=text\][^{}]*)\{width:100%/)[1];
  for (const type of new Set([...source.matchAll(/<input[^>]*type=(text|search|email|url|tel|password|number)\b/g)].map((m) => m[1]))) {
    assert.ok(base.includes(`input[type=${type}]`), `input type=${type} is styled like the other fields`);
  }
});

// The models of a proof search were suggestions of a text field. A browser filters them by the text in the field: with a model saved,
// such as claude-opus-5-5, the list was empty (22 December 2026).
test('the models of the main agent and the sub-agents are lists that offer every model, whatever is saved', () => {
  const form = (saved, typed = {}, strong = 'fable') => {
    const S = { danus: { engine: 'claude' }, models: { names: { 'claude-opus-5-5': 'Opus 5.5, this version only' }, prover: { defaults: { lead_model: 'opus', model: 'opus', strong_model: strong }, choices: saved, efforts: ['low', 'high'] },
      suggest: { claude: [{ id: 'auto', label: 'Automatic' }, { id: 'fable', label: 'Fable, newest (now 5.2)', short: 'Fable 5.2' }, { id: 'opus', label: 'Opus, newest (now 5.5)', short: 'Opus 5.5' }] } } };
    const code = source.slice(source.indexOf('const proofDrafts={}'), source.indexOf('const runForm='));
    return new Function('S', 'e', 'typed', `${source.match(/^const short=.*$/m)[0]}\n${grab('optsHtml')}\n${grab('proverTool')}\nconst LEVELS={low:'Low',high:'High'};\n${code}\nObject.assign(PO, typed);return proofModels();`)(S, (x) => String(x), typed);
  };
  const html = form({ lead_model: 'claude-opus-5-5', model: '' });
  assert.doesNotMatch(html, /datalist|list=/);
  const [lead, sub] = ['lead_model', 'model'].map((m) => html.match(new RegExp(`<select data-pm=${m} .*?</select>`))[0]);
  for (const list of [lead, sub]) for (const id of ['', 'fable', 'opus', '__other']) assert.ok(list.includes(`<option value="${id}"`), id);
  assert.match(lead, /value="claude-opus-5-5" selected>Opus 5.5, this version only</, 'the saved model stays chosen, and named');
  assert.match(sub, /value="" selected>Default · Adaptive</);
  assert.match(html, /Adaptive sub-agents:<\/b> Opus 5.5 starts each task. Fable 5.2/, 'the page says when each model works');
  assert.match(form({ model: 'opus' }), /does every round/);
  assert.match(html, /<b>Main agent:<\/b> the model you chose writes every plan/, 'a chosen main agent is never replaced');
  assert.match(form({}), /After two plans in a row without substantial progress, Fable 5\.2, stronger and heavier on your plan, writes the next one, then Opus 5\.5 leads again/, 'and the default says when the stronger model writes one');
  assert.equal(form({}).match(/selected>Default · Adaptive</g).length, 2, 'both roles are adaptive by default');
  const opus = form({ lead_model: 'opus' }); // the usual model, chosen for every plan (asked on 26 December 2026)
  assert.match(opus, /<select data-pm=lead_model class="mod".*?value="opus" selected/); assert.match(opus, /Changed · default: Adaptive/); assert.match(opus, /<b>Main agent:<\/b> the model you chose writes every plan/);
  assert.match(html, /Changed · default: Adaptive/, 'a choice that is not the default is marked, with the default beside it'); assert.match(html, /data-a=defaults-proof/);
  for (const x of [form({}), form({ lead_model: 'opus' }), form({}, {}, null)]) assert.match(x, /When a search stalls<\/b>[^<]*an adviser[^<]*The main agent stays in charge/, 'the adviser is explained whatever the models');
  assert.doesNotMatch(form({}), /Changed · default|defaults-proof/, 'nothing changed: no mark, no reset');
  assert.match(form({}, {}, null), /data-pm=model [^>]*><option value="" selected>Default · Opus 5.5</, 'one model only: nothing adaptive to explain');
  assert.doesNotMatch(form({}, {}, null), /Adaptive/);
  assert.match(form({ model: 'opus' }), /<select data-pm=model .*?value="opus" selected>/);
  const other = form({ lead_model: 'my-model' }, { claudelead_model: 1 });
  assert.match(other, /value="__other" selected/); assert.match(other, /data-proof-setting=lead_model value="my-model"[^>]*required/);
});

// Working hours was marked "Changed · default: all day" while at its default: a style of its card displayed the mark that `hidden` hides
// (released in 1.26.51, seen on 24 December 2026).
test('no style shows the mark of a changed setting while it is hidden', () => {
  const css = fs.readFileSync('client/oq.py', 'utf8').match(/<style>([^]*?)<\/style><\/head>/)[1].replace(/\/\*[^]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel, body]) => /\.was(:not\(\[hidden\]\))?$/.test(sel.split(',').at(-1).trim()) && /display:(?!none)/.test(body));
  for (const [, sel] of rules) assert.match(sel, /\.was:not\(\[hidden\]\)/, sel.trim());
  assert.ok(rules.length, 'the test still finds the rule');
});
