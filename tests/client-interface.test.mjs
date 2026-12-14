// Exercise the local interface against synthetic state. No network, accounts or AI tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const page = fs.readFileSync('client/oq.py','utf8').split("UI_HTML = r'''")[1].split("'''")[0];
const script = page.split('<script>').at(-1).split('load();setInterval(')[0];
function client() {
  const handlers = {}, main={classList:{toggle(){}},querySelector:s=>s==='h1'?{}:null,innerHTML:''};
  const document = {addEventListener(key,fn){(handlers[key]??=[]).push(fn)},querySelectorAll:()=>[],
    getElementById:id=>id==='m'?main:id==='ver'?{}:null,querySelector:()=>null};
  const box=vm.createContext({document,location:{hash:'#backup'},history:{replaceState(){}},confirm:()=>false});
  vm.runInContext(script,box);
  vm.runInContext(`
    S={connected:true,limits:{kinds:['ask'],max_session_percent:90,max_weekly_percent:95},
      danus:{engine:'chatgpt'},projects:[{id:2,title:'Finite sets',paused:true}],jobs:{},
      backup:{settings:{enabled:true,folder:'',every_days:7,keep:4},projects:[]},
      models:{auto:{codex:{}},suggest:{codex:[]},choices:{}},log:[],day:{}};
    draft={...S.limits};O[2]={questions:[],requests:[]};BD={...S.backup.settings,keep:8};
  `,box);
  return {run:src=>vm.runInContext(src,box),handlers,document,main};
}

// Mobile navigation used to hide its only accessible labels and overflow the window.
test('all six destinations remain named in compact navigation',()=>{
  assert.equal((page.match(/<button data-v=/g)||[]).length,6);
  assert.match(page,/nav button\[data-v=danus\] span\{[^}]*clip-path:inset\(50%\)/);
  assert.match(page,/nav\{[^}]*grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/);
  assert.match(page,/\.panel\{[^}]*overflow-wrap:anywhere/);
});

// A change of tab discarded the new backup folder or schedule without asking.
test('cancel leaving an edited backup schedule, and keep the draft',()=>{
  const {handlers,run}=client();
  const event={target:{closest:s=>s==='button'?{dataset:{v:'home'}}:null}};
  for(const click of handlers.click)click(event);
  assert.equal(run('view'),'backup');
  assert.equal(run('BD.keep'),8);
  assert.match(run('backup()'),/Unsaved changes/);
});

// The periodic poll replaced focused buttons and collapsed keyboard navigation.
test('a clock refresh leaves unchanged content and keyboard focus intact',()=>{
  const {run,document,main}=client();
  run('render()');
  let writes=0;
  Object.defineProperty(main,'innerHTML',{set(){writes++}});
  document.activeElement={tagName:'BUTTON'};
  run('render(true)');
  assert.equal(writes,0);
});

// A disabled project could be selected by the browser while Start sent project 0.
test('all projects paused gives a way back to Home and no invalid start button',()=>{
  const {run}=client();
  const html=run('runForm()');
  assert.doesNotMatch(html,/data-a=danusrun/);
  assert.match(html,/data-go=home/);
});

// A form opened before changing Limits could still show and submit the old thresholds.
test('effective run thresholds follow lower limits without raising a custom stop',()=>{
  const {run}=client();
  run("S.projects[0].paused=false;runForm();R.stop_weekly=85;R.stop_session=20;S.limits.max_weekly_percent=35;runForm()");
  assert.equal(run('R.stop_weekly'),35);
  assert.equal(run('R.stop_session'),20);
});

// Every row used to announce just "Model", even for local LaTeX compilation.
test('work model controls identify the job and local compilation has no model',()=>{
  const {run}=client();
  assert.match(run("workRow('ask','Answer @AI','Help','codex')"),/aria-label="Model for Answer @AI"/);
  assert.doesNotMatch(run("workRow('latex','LaTeX documents','Compile','codex')"),/data-msel/);
});

// A signed-in computer with no provider selected showed the steps but no way to continue.
test('setup always offers Accounts until a provider is selected',()=>{
  const {run}=client();
  assert.match(run("S.running=false;S.tools={codex:{signed_in:true}};onboard()"),/data-go=account/);
});

// A stop at 50% looked inconsistent with a higher weekly cap on the Limits page.
test('show both ceilings and let the user copy general limits into a single run',()=>{
  const {run}=client();
  const html=run('S.projects[0].paused=false;runForm()');
  assert.match(html,/data-a=match-limits/);
  assert.match(html,/90% session.+95% weekly/);
  assert.equal(run('R.stop_weekly'),50);
  run('matchRunLimits()');
  assert.equal(run('R.stop_weekly'),95);
  assert.equal(run('R.stop_session'),90);
  assert.doesNotMatch(run('runForm()'),/data-a=match-limits/);
  assert.doesNotMatch(run("S.danus.engine='claude';runForm()"),/data-a=match-limits/);
});

// A slow sign-in or usage probe should not look like a pause or an empty project list.
test('local pages distinguish pending checks from a real hold', () => {
  const {run}=client();
  run("Object.assign(S,{checking_tools:true,loading_projects:true,checking_usage:true,running:true,provider:'codex',tools:{}})");
  assert.match(run('hero()+topbar()'), /Checking usage/);
  assert.doesNotMatch(run('hero()+topbar()'), /On hold/);
  assert.match(run('projects()'), /Loading projects/);
  assert.match(run('danus()'), /Loading projects and accounts/);
  assert.match(run('work()'), /Checking accounts/);
  assert.match(run('backup()'), /Loading projects/);
  assert.match(run("S.checking_usage=false;S.reason='Weekly quota';hero()"), /On hold/);
});
