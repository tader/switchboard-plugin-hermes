import { DatabaseSync } from 'node:sqlite';
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { profiles, tokens, profileScope } from '../lib/engine.js';

const schema = {
  actions: ['scope','key','fingerprint','value'],
  control_claims: ['scope','target','key'],
  run_slots: ['scope','slot'],
  runs: ['scope','id','value'],
  retired_runs: ['scope','id','value'],
  events: ['scope','run','seq','value','bytes'],
};
const check = value => { if (!value) throw Error('Incompatible gateway ledger'); };

// Offline only. Keep the original file, scope and row identities. A change to
// any row during review must invalidate approval, including another profile.
export function inspectLedger(directory, connection, approvedProfiles) {
  const rows=profiles(connection.config),keys=tokens(connection.credentials.tokens,rows);
  check(connection.id && isDeepStrictEqual(rows,approvedProfiles));
  check(connection.account.id===createHash('sha256').update(JSON.stringify(rows)).digest('hex'));
  const scopes=new Set(rows.map(row=>profileScope(connection.id,row,keys[row.id])));
  const file=join(directory,'hermes.sqlite');
  check(realpathSync(file)===file);
  const stat=lstatSync(file);
  check(stat.isFile() && stat.nlink===1);
  for (const suffix of ['-journal','-wal','-shm']) check(!lstatSync(file+suffix,{throwIfNoEntry:false}));
  const database=new DatabaseSync(file,{readOnly:true});
  try {
    database.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    check(database.prepare('PRAGMA quick_check').get().quick_check==='ok');
    const tables=database.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(row=>row.name);
    check(isDeepStrictEqual(tables,Object.keys(schema).sort()));
    check(!database.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get());
    const hash=createHash('sha256').update(JSON.stringify([...scopes]));
    const counts={};
    for (const [table,fields] of Object.entries(schema)) {
      check(isDeepStrictEqual(database.prepare('PRAGMA table_info('+table+')').all().map(column=>column.name),fields));
      counts[table]=0;
      hash.update(table);
      for (const row of database.prepare('SELECT * FROM '+table+' ORDER BY rowid').iterate()) {
        check(/^[0-9a-f]{64}$/.test(row.scope));
        if (fields.includes('value')) {
          const value=JSON.parse(row.value);
          if(table==='actions')check(value.operationId===row.key && ['reserved','uncertain','accepted','rejected'].includes(value.status));
          if(table==='runs'||table==='retired_runs')check(value.runId===row.id);
          if(table==='events')check(value.seq===row.seq && Buffer.byteLength(row.value)===row.bytes);
        }
        hash.update(JSON.stringify(row));
        if(scopes.has(row.scope))counts[table]++;
      }
    }
    for (const query of [
      "SELECT 1 FROM control_claims c WHERE NOT EXISTS (SELECT 1 FROM actions a WHERE a.scope=c.scope AND a.key=c.key)",
      "SELECT 1 FROM events e WHERE NOT EXISTS (SELECT 1 FROM runs r WHERE r.scope=e.scope AND r.id=e.run)",
      "SELECT 1 FROM runs r JOIN retired_runs t ON t.scope=r.scope AND t.id=r.id",
      "SELECT 1 FROM runs r WHERE NOT EXISTS (SELECT 1 FROM run_slots s WHERE s.scope=r.scope AND s.slot='run:'||r.id)",
    ])check(!database.prepare(query).get());
    return {counts,review:hash.digest('hex')};
  } finally { database.close(); }
}
