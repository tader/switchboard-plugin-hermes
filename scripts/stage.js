import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {operations,openapi} from '../lib/operations.js';
import manifest from '../plugin.json' with {type:'json'};

const gateway={suffix:'gateway',read:[],write:[]};
for(const op of operations)gateway[op.readOnly?'read':'write'].push('/operations/'+op.id);
const program={type:'program',name:'gateway',repository:'tader/switchboard-plugin-hermes',background:true,bridge:{gateway}};
export const permissions={
  version:1, required:[{...program,actions:['read']}],
  optional:[{feature:'changes',reason:'Create sessions, run models, stop runs, answer prompts and retire snapshots',grants:[{...program,actions:['write']}]}],
};
export const staged={...manifest,main:'isolated.js',apiReference:'openapi.json',permissions};
export const reference=structuredClone(openapi());
delete reference.servers;
reference.info.version=manifest.version;
function typedEnums(value) {
  if(value && typeof value==='object'){
    if(Array.isArray(value.enum) && !value.type)value.type='string';
    for(const nested of Object.values(value))typedEnums(nested);
  }
}
typedEnums(reference);
export function stageProgram(directory){
  mkdirSync(directory,{mode:0o700});
  mkdirSync(join(directory,'lib'),{mode:0o700});
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  const records=[];
  for(const path of ['entry.mjs','lib/engine.js','lib/operations.js','lib/sse.js','lib/store.js','package.json']){
    const bytes=path==='package.json'?Buffer.from('{"type":"module"}'):readFileSync(new URL('../'+path,import.meta.url));
    writeFileSync(join(directory,path),bytes,{flag:'wx',mode:0o400,flush:true});
    records.push([path,digest(bytes)]);
  }
  return digest(JSON.stringify(records));
}
export function stageWorker(directory){
  mkdirSync(directory,{mode:0o700});
  for(const [name,value] of [['plugin.json',staged],['openapi.json',reference]])
    writeFileSync(join(directory,name),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  writeFileSync(join(directory,'isolated.js'),readFileSync(new URL('../isolated.js',import.meta.url)),{flag:'wx',mode:0o600});
}
if(import.meta.main){
  const [directory,...extra]=process.argv.slice(2);
  if(!directory||extra.length)throw Error('Provide one new program directory');
  console.log(stageProgram(directory));
}
