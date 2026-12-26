import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {spawnSync} from 'node:child_process';
import {Gateway,secret} from './mock.js';
import {stageWorker,stageProgram,staged,reference} from '../scripts/stage.js';
import {Engine} from '../lib/engine.js';
import {operations} from '../lib/operations.js';

const core=process.env.HERMES_TEST_CORE;
test('stopped migration retains receipts and keys, starts no program, then opt-in enables the approved gateway', {skip:!core&&'Set HERMES_TEST_CORE'},async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'gateway-')));
  process.env.SWITCHBOARD_DATA_DIR=root;
  process.env.SWITCHBOARD_WATCH_PLUGINS='false';
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}));
  const gateway=new Gateway();
  const upstream=createServer(async(req,res)=>{
    try{
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const headers={...req.headers,'Idempotency-Key':req.headers['idempotency-key']};
      const response=await gateway.fetch('http://127.0.0.1'+req.url,{method:req.method,headers,body:Buffer.concat(chunks).toString()||undefined});
      res.writeHead(response.status,Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    }catch{res.writeHead(500);res.end();}
  });
  upstream.listen(0,'127.0.0.1');
  await once(upstream,'listening');
  t.after(()=>{upstream.closeAllConnections();upstream.close()});
  const load=name=>import(pathToFileURL(join(core,'server',name+'.ts')));
  const {initKey,encrypt,decrypt,sha256}=await load('crypto');
  const database=await load('db');
  const {protectSettings,connectionStamp}=await load('plugins/upgrade-settings');
  const {approve,isolatedPackage,saveDecision}=await load('plugins/sandbox/approval');
  const {isolatedInstance,localDispatch}=await load('plugins/sandbox/instance');
  const {bridgeDigest}=await load('plugins/sandbox/program-bridge');
  initKey();database.initDb();
  t.after(()=>{if(database.db.isOpen)database.db.close()});
  const {one,run}=database;
  const source={type:'github',repo:'tader/switchboard-plugin-hermes',path:'',commit:'a'.repeat(40)};
  const target={...source,commit:'b'.repeat(40)};
  const dir=join(root,'plugins','hermes'),directory=join(root,'program');
  mkdirSync(join(root,'plugins'));
  stageWorker(dir);
  const hash=stageProgram(directory);
  assert.equal(bridgeDigest(directory),hash);
  const pkg=isolatedPackage(dir,staged,target);
  if(JSON.parse(readFileSync('plugin.json')).main==='isolated.js'){
    assert.deepEqual(JSON.parse(readFileSync('openapi.json')),reference);
    assert.deepEqual(JSON.parse(readFileSync('plugin.json')),staged);
    assert.equal(isolatedPackage(process.cwd(),staged,target).digest,pkg.digest);
  }
  assert.equal(Object.keys(pkg.apiReference.paths).length,operations.length);
  saveDecision('hermes',approve(pkg,'admin',['changes']));
  const id='c',user='u',tokens={default:secret},profiles=[{id:'default',baseUrl:'http://127.0.0.1:'+upstream.address().port}];
  const subject=sha256(JSON.stringify(profiles));
  run("INSERT INTO users(id,username,created_at) VALUES('u','sample',1)");
  run(`INSERT INTO connections(id,user_id,service_id,method_id,name,account_id,account_label,config_enc,credentials_enc,created_at,updated_at)
    VALUES('c','u','hermes-gateway','gateway','sample',?,'Example',?,?,1,1)`,subject,encrypt({profiles}),encrypt({tokens}));
  const read=()=>one("SELECT * FROM connections WHERE id='c'");
  const old=read();
  const settings=protectSettings({source,manifest:{id:'hermes',name:'Sample',version:'0.3.0'}},{manifest:staged,source:target},null,[connectionStamp(old)]);
  run("INSERT INTO plugins(id,source,settings_enc) VALUES('hermes',?,?)",JSON.stringify(target),settings);
  const data=join(root,'plugin-data','hermes');
  const legacy=new Engine(data,{fetch:gateway.fetch});
  const request={profile:'default',operationId:'create/1',title:'Private fixture'};
  const receipt=await legacy.call({id,config:{profiles},credentials:{tokens}},'hermes.session.create',request);
  await legacy.close();
  const ledger=join(data,'hermes.sqlite'),before=readFileSync(ledger);
  const spec={id:'hermes',repo:source.repo,path:'',from:source.commit,to:target.commit,permissions:staged.permissions,profiles,
    gateway:{service:'hermes-gateway',method:'gateway',digest:pkg.digest,sha256:hash}};
  const file=join(root,'review.json');
  writeFileSync(file,JSON.stringify(spec));
  writeFileSync(join(root,'isolated-private','plugin-resources.json'),JSON.stringify({bridges:[{
    plugin:'hermes',name:'gateway',user,repository:source.repo,source:source.repo+'/',directory,sha256:hash,
    actions:['read','write'],allowUnrestrictedProcess:true,gateway:{profiles,allowProfileTokens:true},
  }]}));
  const calls=gateway.calls.length;
  database.db.close();
  function migrate(...extra){
    const result=spawnSync(process.execPath,['scripts/migrate.js',core,file,id,...extra],{encoding:'utf8'});
    assert(!JSON.stringify(result).includes(secret));
    assert(!result.stdout.includes('Private fixture'));
    assert.equal(result.status,0,result.stderr);
    return result.stdout;
  }
  const preview=JSON.parse(migrate());
  assert.equal(preview.counts.actions,1);
  migrate('--apply',preview.review);
  assert.deepEqual(readFileSync(ledger),before);
  database.openCurrentDb(false);
  assert.equal(gateway.calls.length,calls);
  const saved=read(),credentials=decrypt(saved.credentials_enc);
  assert.equal(credentials.recovery.credentials,old.credentials_enc);
  assert.deepEqual(credentials.session.tokens,tokens);
  const instance=await isolatedInstance({id:'hermes',manifest:staged,source:target,dir,enabled:true,
    origin:'installed',overridesBuiltin:false,services:[],logs:[],status:'active'});
  t.after(()=>instance.dispose());
  const service=instance.services[0],method=service.authMethods[0],dispatch=localDispatch.get(service);
  assert.equal(saved.method_id,method.id);
  let values=decrypt(saved.config_enc);
  const call=async(name,body)=>{
    const response=await dispatch(new URL('https://isolated.invalid/operations/hermes.'+name),'POST',undefined,
      {user,connection:id,values,session:credentials.session,body:JSON.stringify({profile:'default',...body})});
    const result=await response.json();
    assert(!JSON.stringify(result).includes(secret));
    assert.equal(response.status,200,JSON.stringify(result));
    return result;
  };
  await assert.rejects(call('action.get',{operationId:request.operationId}));
  const {plugins}=await load('plugins/manager');
  const {startConnect}=await load('connections');
  const {createSession}=await load('users');
  const {COOKIE}=await load('auth');
  const {proxy}=await load('routes/connections');
  plugins.services.set(service.id,{pluginId:'hermes',service});
  t.after(()=>plugins.services.delete(service.id));
  const consent=async changes=>{
    await startConnect({id:user,username:'sample',role:'admin'},{service:service.id,connection:id,method:method.id,
      config:{profiles:JSON.stringify(profiles),acceptProgram:true,[method.fields.at(-1).key]:changes}});
    const fresh=read();
    assert.equal(decrypt(fresh.credentials_enc).recovery.credentials,old.credentials_enc);
    values=decrypt(fresh.config_enc);
  };
  await consent(false);
  assert.deepEqual(await call('action.get',{operationId:request.operationId}),receipt);
  await assert.rejects(call('session.create',request));
  await consent(true);
  assert.deepEqual(await call('session.create',request),receipt);
  assert.equal(gateway.calls.length,calls);
  const app=new proxy.constructor();
  app.route('/proxy',proxy);
  const response=await app.request('/proxy/sample/operations/hermes.run.create',{
    method:'POST',headers:{cookie:COOKIE+'='+createSession(user),'sec-fetch-site':'same-origin','content-type':'application/json'},
    body:JSON.stringify({profile:'default',operationId:'start/1',sessionId:receipt.sessionId,
      input:[{type:'input_text',text:'Hi'},{type:'input_image',image_url:'data:image/png;base64,'+Buffer.alloc(300*1024).toString('base64')}]}),
  });
  assert.equal(response.status,200);
  const started=await response.json();
  assert.equal(started.status,'accepted');
  let page;
  for(let i=0;i<20;i++){
    page=await call('run.events',{runId:started.result.run_id});
    if(page.events.length===2)break;
    await delay(50);
  }
  assert.equal(page.events.length,2);
  assert.equal(gateway.writes().length,2);
});
