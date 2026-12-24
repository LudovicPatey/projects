// Exercise the shipped client script without contacting a model or the platform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const page = execFileSync('python3', ['-B', '-c', 'import sys; sys.path.insert(0,"client"); import oq; print(oq.client_page("test") if hasattr(oq,"client_page") else oq.UI_HTML)'], { encoding:'utf8' });
const run = { id:'a1b2c3d4e5', task_id:21, project_id:2, campaign_id:8, lead_model:'gpt-6.2-sol', lead_effort:'high', active:true, status:'running', fact_count:2 };
function ui(fetch) {
  const box = vm.createContext({ location:{hash:'#danus'}, document:{compatMode:'CSS1Compat',addEventListener(){},getElementById(){},querySelector(){}}, fetch, console, setTimeout, clearTimeout });
  for (const [,script] of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    vm.runInContext(script.split('load();setInterval(')[0],box);
  }
  box.run = run;
  return vm.runInContext(`
    RV=run.id;S={runs:[run],projects:[{id:2,title:'Finite sets'}],danus:{},tools:{},url:'https://example.test'};
    ({markdown:chatMarkdown, key:chatSendKey, position:chatPosition, render:(data,extra={})=>{
      PC={...chatState(run),data,...extra}; return proverConversation(run)
    },state:()=>PC,request:requestLead, leave:()=>{view='home'}, switchRun:()=>{PC=chatState({...run,id:'ffffffffff',task_id:22})}})
  `,box);
}

test('lead chat formats proofs and code offline and treats untrusted message text as text', () => {
  const {markdown} = ui();
  const body = markdown('## Proof\n**Step 1**\n\n- A $x^2$\n- B\n\n\\[\\frac{1}{2}\\]\n\n```py\nprint("$x$")\n```\n<img onerror=alert(1)>');
  for(const re of [/<h3>/, /<strong>Step 1<\/strong>/, /<ul>/, /<msup>/, /<mfrac>/, /<pre>/, /\$x\$/, /&lt;img/]) assert.match(body,re);
  assert.doesNotMatch(body, /<img|<script/);
  assert.doesNotMatch(markdown('$\\href{javascript:evil()}{x}$ <a href="x">'), /<a\b|href="javascript/);
  assert.match(markdown('$\\unknowncommand$'), /unknowncommand/);
});

test('lead chat distinguishes speakers, drafts and pending Mail replies', () => {
  const {render} = ui();
  const empty = render({ messages:[] });
  assert.match(empty,/data-chat-prompt/);
  assert.match(empty,/maxlength=4000/);
  assert.match(empty,/data-a=prover-send disabled/);
  const data = {conversation_id:7,messages:[{speaker:'You',text:'Question <script>'},{speaker:'Main agent',text:'Reply'},{speaker:'Participant',text:'Follow up'}]};
  const html = render(data,{draft:'</textarea>hi'});
  assert.match(html,/class="chat-turn mine"/);
  assert.match(html,/Participant/);
  assert.match(html,/&lt;\/textarea&gt;hi/);
  assert.match(html,/conversations\/7/);
  assert.doesNotMatch(html,/<script>/);
  assert.match(render({...data,pending_id:9}),/data-a=prover-retry/);
  assert.match(render(null,{error:'Offline'}),/data-a=prover-reload/);
});

test('Enter sends, while Shift+Enter, repeated keys and IME composition leave the draft alone', () => {
  const {key} = ui();
  assert.ok(key({key:'Enter'}));
  for (const flag of ['shiftKey','isComposing','repeat']) assert.ok(!key({key:'Enter',[flag]:true}));
  assert.ok(!key({key:'x'}));
});

// A slow reply must not cross runs or submit the question twice.
test('a late reply cannot overwrite a different conversation', async () => {
  let finish, calls = 0;
  const chat=ui(()=>{calls++;return new Promise(resolve=>{finish=resolve})});
  chat.render({messages:[]},{draft:'Progress?'});
  chat.leave();
  const pending=chat.request({question:'Progress?'});
  await chat.request({question:'Progress?'});
  assert.equal(calls,1);
  chat.switchRun();
  finish({ok:true,json:async()=>({messages:[{text:'Answer'}]})});
  await pending;
  assert.equal(chat.state().id,'ffffffffff');
  assert.equal(chat.state().data,null);
});

// A long answer used to open on its last lines, even when the reader had scrolled up.
test('new responses start at the question or the beginning of a long reply and preserve a reader’s place', () => {
  const { position } = ui();
  assert.equal(position(250,2200,500,700,780),250);
  assert.equal(position(null,2200,500,700,780),680);
  assert.equal(position(null,2200,500,100,780),760);
  assert.equal(position(null,2200,500,1900,2010),1700);
});

test('after a lost response, recover the pending question from Mail without posting it twice', async () => {
  const calls=[];
  const chat=ui(async (url,opts)=>{
    const req=JSON.parse(opts.body);calls.push(req);
    if(req.question)throw new Error('Offline');
    return {ok:true,json:async()=>({pending_id:12,messages:[{id:12,text:'Progress?',speaker:'You'}]})}
  });
  chat.render({messages:[]},{draft:'Progress?'});
  chat.leave();
  await chat.request({question:'Progress?'});
  assert.equal(chat.state().draft,'');
  assert.equal(chat.state().data.pending_id,12);
  assert.deepEqual(calls,[{run:run.id,task_id:21,question:'Progress?'},{run:run.id,task_id:21}]);
});
