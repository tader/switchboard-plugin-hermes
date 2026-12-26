// Local, separately approved program. Switchboard starts it with private pipes.
// Never expose errors, request bodies, credentials or URLs on the control channel.
import { createInterface } from 'node:readline';
import { Engine, profiles, tokens, scrub } from './lib/engine.js';
import { operations, Fault } from './lib/operations.js';

const engine = new Engine(process.argv[2]);
const pending = new Map();
const send = value => process.stdout.write(JSON.stringify(value)+'\n');
async function run(id, input, signal) {
  try {
    const op=operations.find(o=>'/operations/'+o.id===input.path);
    if (!op || input.operation!=='request' || typeof input.connection!=='string' || !input.connection ||
        input.write!==!op.readOnly) throw new Fault('operation_not_approved',403);
    const rows=profiles(input),keys=tokens(input.tokens,rows);
    if (JSON.stringify(rows)!==JSON.stringify(input.profiles)) throw new Fault('invalid_profile_configuration',403);
    const conn={id:input.connection,config:{profiles:rows},credentials:{tokens:keys}};
    const size=Buffer.byteLength(JSON.stringify(input.body));
    if (size>(op.id==='hermes.run.create'?6*1024*1024:262144)) throw new Fault('request_too_large',413);
    const body=await engine.call(conn,op.id,input.body,signal);
    if (!signal.aborted) send({id,ok:true,result:{status:200,body:scrub(body,Object.values(keys))}});
  } catch (error) {
    if (!signal.aborted) send({id,ok:true,result:{
      status:error instanceof Fault?error.status:500,
      body:{error:error instanceof Fault&&/^[a-z0-9_]{1,80}$/.test(error.code)?error.code:'gateway_unavailable'},
    }});
  } finally {pending.delete(id);}
}
const commands=createInterface({input:process.stdin,crlfDelay:Infinity});
try {
  for await (const line of commands) {
    if (Buffer.byteLength(line)>7*1024*1024)break;
    const {id,input,cancel}=JSON.parse(line);
    if (typeof id!=='string' || id.length>64)break;
    if (cancel===true) {pending.get(id)?.abort();continue;}
    if (!input || pending.has(id) || pending.size>=64)break;
    const task=new AbortController();
    pending.set(id,task);
    void run(id,input,task.signal);
  }
} catch {process.exitCode=1;}
finally {
  for(const task of pending.values())task.abort();
  commands.close();
  await engine.close();
}
