import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {lstatSync,readFileSync,createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {inspectLedger} from './verify-ledger.js';

// Never run an installed program while converting the original credentials.
export async function inspect(load,policy,id,review) {
  const {db,one}=await load('db');
  const {config}=await load('config');
  const {decrypt}=await load('crypto');
  const {inspectHost}=await load('plugins/migrate-host');
  const {profiles,...pin}=policy;
  if(pin.id!=='hermes'||pin.gateway.method!=='gateway'||pin.gateway.service!=='hermes-gateway'||
      pin.gateway.ledger!==undefined || (review!==undefined&&!db.isTransaction))throw Error('Invalid transition');
  const row=one("SELECT * FROM connections WHERE service_id='hermes-gateway' AND method_id='gateway' AND id=? AND peer_id IS NULL AND credential_id IS NULL",id);
  const dir=join(config.dataDir,'plugin-data','hermes');
  const {counts}=inspectLedger(dir,{id,account:{id:row.account_id},config:decrypt(row.config_enc),credentials:decrypt(row.credentials_enc)},profiles);
  const file='hermes.sqlite';
  const bytes=createHash('sha256');
  for await (const chunk of createReadStream(join(dir,file)))bytes.update(chunk);
  const ledger={file,sha256:bytes.digest('hex')};
  const result=await inspectHost({...pin,gateway:{...pin.gateway,ledger}},id,review);
  return {...result,counts};
}
if(import.meta.main) {
  try {
    const [core,file,id,flag,review,...extra]=process.argv.slice(2);
    if(!process.env.SWITCHBOARD_DATA_DIR || !core || !file || !id || extra.length ||
       (flag!==undefined && (flag!=='--apply'||!/^[a-f0-9]{64}$/.test(review))))throw Error();
    const policy=JSON.parse(readFileSync(file,'utf8'));
    const load=name=>import(pathToFileURL(join(core,'server',name+'.ts')));
    const {config}=await load('config');
    const {lockInstance}=await load('updates/instance-lock');
    const unlock=lockInstance(config.dataDir);
    try {
      if(!config.secretKey&&!lstatSync(join(config.dataDir,'secret.key')).isFile())throw Error();
      (await load('crypto')).initKey();
      const database=await load('db');
      database.openCurrentDb(!review);
      const {db}=database;
      try {
        if(review)db.exec('BEGIN IMMEDIATE');
        const result=await inspect(load,policy,id,review);
        if(review)db.exec('COMMIT');
        console.log(review?'Connection preserved. Confirm external profile access before use.':JSON.stringify(result,null,2));
      } finally {if(db.isTransaction)db.exec('ROLLBACK');db.close();}
    } finally {unlock();}
  } catch {
    console.error('Migration stopped. Check the stopped instance, approved profiles, pinned program, ledger and review.');
    process.exitCode=1;
  }
}
