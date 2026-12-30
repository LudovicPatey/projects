// The client used to get a full history for every project before it could show any tab.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { startApp } from './harness.mjs';

test('compact lists use bounded queries, respect membership and hide private tasks and goals', async t=>{
  const app=await startApp(); t.after(app.stop);
  const a=await app.signIn('0000-0002-1825-0097'), b=await app.signIn('0000-0001-5109-3700'), stranger=await app.signIn('0000-0002-1694-233X');
  const post=async(path,body)=>(await app.call(a,'POST',path,body)).data;
  const pid=(await post('/api/projects',{title:'Shared'})).id;
  await post('/api/projects/'+pid+'/members',{orcid:'0000-0001-5109-3700'});
  const q=(await post('/api/projects/'+pid+'/questions',{title:'Goal',statement_html:'<p>Long proof</p>'})).id;
  const cid=(await post('/api/projects/'+pid+'/conversations',{subject:'Private',participant_ids:[a.id],body_text:'Personal notes'})).id;
  assert.ok(cid && q);
  execFileSync('python3',['-c',`import sqlite3
db=sqlite3.connect('storage/t.sqlite')
for conv,msg in [(None,'Allowed'),(${cid},'Secret')]:
 db.execute("INSERT INTO ai_tasks (project_id,kind,status,conversation_id,prompt_text,created_at,updated_at) VALUES (?, 'derive','pending',?,?,datetime('now'),datetime('now'))",(${pid},conv,msg))
for status,result in [('done','{"fact_ids":[3,7]}'),('done','bad legacy reply'),('failed','{"fact_ids":[8]}')]:
 db.execute("INSERT INTO ai_tasks (project_id,kind,status,result_json,created_at,updated_at,ai_generation_ms) VALUES (?, 'review',?,?,datetime('now'),datetime('now'),50)",(${pid},status,result))
db.commit()`],{cwd:app.dir});
  // Count SQL on the disposable server only.
  const path=app.dir+'/src/Db.php';
  fs.writeFileSync(path,fs.readFileSync(path,'utf8').replace('        // Nothing is lost:',"        static $queries = 0; header('X-Queries: '.(++$queries));\n        // Nothing is lost:"));
  // PHP looks for a changed file every 2 seconds only (opcache.revalidate_freq): wait until every worker of the server counts.
  for(let seen=0,i=0;seen<8&&i<100;i++){const r=await fetch(app.base+'/api/projects?client=1',{headers:{Cookie:a.cookie}});await r.arrayBuffer();
    if(r.headers.get('X-Queries'))seen++;else{seen=0;await new Promise(d=>setTimeout(d,100));}}
  async function get(url,who=a){
    const res=await fetch(app.base+url,{headers:{Cookie:who.cookie}});
    assert.equal(res.status,200);const n=Number(res.headers.get('X-Queries'));assert.ok(n>0);
    return {n,...await res.json()};
  }
  const compact='/api/projects?client=1', goals='/api/projects/'+pid+'/questions?client=1';
  const one=await get(compact),web=await get('/api/projects');
  assert.equal(one.client_summary,true);
  assert.deepEqual(one.projects,[{id:pid,title:'Shared',waiting:2,running:0,review:0}]);
  assert.equal((await get(compact,b)).projects[0].waiting,1);
  assert.deepEqual((await get(compact,stranger)).projects,[]);
  assert.equal((await app.call(stranger,'GET',goals)).status,403);
  const options=await get(goals,b);
  assert.deepEqual(options.questions,[{id:q,parent_id:null,title:'Goal',status:'open'}]);
  assert.deepEqual(options.requests.map(r=>r.label),['Allowed']);
  assert.equal((await get(goals)).requests.length,2);
  assert.equal(web.projects[0].counts.questions,1);
  assert.deepEqual(web.projects[0].ai_time.standard,{ms:150,tasks:3,facts:2});
  // The totals index holds the derived count so the list never parses the reply text.
  execFileSync('python3',['-c',`import sqlite3
db=sqlite3.connect('storage/t.sqlite')
assert [r[2] for r in db.execute('pragma index_info(idx_ai_totals)')]==['project_id','status','kind','ai_generation_ms','result_fact_count','conversation_id']
assert db.execute('select sum(result_fact_count) from ai_tasks where status="done"').fetchone()==(2,)
`],{cwd:app.dir});
  for(let i=0;i<8;i++)await post('/api/projects',{title:'Project '+i});
  assert.equal((await get(compact)).n,one.n);
  const many=await get('/api/projects');
  assert.equal(many.n,web.n);
  assert.equal(many.projects.length,9);
  assert.deepEqual(many.projects.find(p=>p.id===pid),web.projects[0]);
});

test('slow tools and network leave local settings available, with one refresh per account',()=>{
  execFileSync('python3',['-B','-c',`import os,sys,threading,time,tempfile
sys.path.insert(0,'client')
with tempfile.TemporaryDirectory() as root:
 os.environ.update(HOME=root,OQ_CONFIG_DIR=root,OQ_KEY='ouk_first',OQ_URL='https://test.invalid')
 import oq
 started=threading.Event(); release=threading.Event(); calls=[]
 oq.extend_path=lambda:None
 oq.shutil.which=lambda name:None
 oq.tool_signed_in=lambda n:release.wait(3)
 oq.refresh_procedures=lambda a:None
 def get(a,path):
  calls.append((a.key,path));started.set()
  if a.key=='ouk_first':release.wait(3)
  return {'client_summary':True,'projects':[dict(id=1,title='Old' if a.key=='ouk_first' else 'New',waiting=0,running=0,review=0)]}
 oq.Api.get=get
 s=oq.Service()
 first=s.state(quick=True)
 assert first['limits'] and first['refreshing'] and not first['projects']
 assert started.wait(1)
 for i in range(5):s.state(quick=True)
 assert calls==[('ouk_first','/api/projects?client=1')],calls
 os.environ['OQ_KEY']='ouk_second'
 s.state(quick=True)
 release.set()
 for i in range(100):
  row=s.state(quick=True)
  if not row['refreshing']:break
  time.sleep(.01)
 assert row['projects'][0]['title']=='New' and not row['refreshing']
 assert len(calls)==2,calls
 assert 'ouk_' not in str(row)
 os.environ.pop('OQ_KEY')
 assert not s.state(quick=True)['projects']
`],{timeout:8000});
});

// Reading N projects used to walk the same backup directory N times per poll.
test('one backup directory scan per snapshot, separated by project',()=>{
  execFileSync('python3',['-B','-c',`import os,sys,tempfile,pathlib
sys.path.insert(0,'client')
with tempfile.TemporaryDirectory() as root:
 os.environ.update(HOME=root,OQ_CONFIG_DIR=root)
 import oq
 class Folder:
  scans=0
  def iterdir(self):
   self.scans+=1
   return pathlib.Path(root).iterdir()
 folder=Folder()
 oq.backup_folder=lambda *args:folder
 for pid in (1,2,99):
  for day in (13,12):
   pathlib.Path(root,f'oq-project-{pid}-202612{day}-120000.zip').write_bytes(b'x'*pid)
 rows=oq.backup_public([dict(id=i,title=str(i)) for i in range(1,20)])['projects']
 assert folder.scans==1
 assert rows[0]['size']==2 and rows[1]['size']==4 and rows[2]['count']==0
 assert rows[0]['latest']=='oq-project-1-20261213-120000.zip'
`]);
});

test('upgrading an existing queue indexes old answers and keeps the count current', async t=>{
  const app=await startApp(); t.after(app.stop);
  const a=await app.signIn('0000-0002-1825-0097');
  const pid=(await app.call(a,'POST','/api/projects',{title:'Existing'})).data.id;
  const sql=code=>execFileSync('python3',['-c',`import sqlite3
db=sqlite3.connect('storage/t.sqlite')
${code}
db.commit()`],{cwd:app.dir});
  sql(`db.execute('DROP INDEX idx_ai_totals')
db.execute('ALTER TABLE ai_tasks DROP COLUMN result_fact_count')
db.execute("INSERT INTO ai_tasks (project_id,kind,status,result_json,created_at,updated_at) VALUES (?, 'derive','done',?,datetime('now'),datetime('now'))",(${pid},'{"fact_ids":[1,2]}'))`);
  for(let i=0;i<2;i++)execFileSync('php',['bin/install.php'],{cwd:app.dir});
  const total=async()=>(await app.call(a,'GET','/api/projects')).data.projects[0].ai_time.proving.facts;
  assert.equal(await total(),2);
  sql(`db.execute('UPDATE ai_tasks SET result_json=?',('{"fact_ids":[1]}',))`);
  assert.equal(await total(),1);
});
