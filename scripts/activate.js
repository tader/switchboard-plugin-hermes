import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {staged,reference} from './stage.js';

function check(value){if(!value)throw Error('Check the released core, clean checkout and activation inputs');}
export function activationFiles(root,tag,commit){
  check(/^v\d+\.\d+\.\d+$/.test(tag)&&/^[a-f0-9]{40}$/.test(commit));
  const read=file=>readFileSync(join(root,file),'utf8');
  const current=JSON.parse(read('plugin.json'));
  check(current.main==='index.js'&&!current.permissions&&!existsSync(join(root,'openapi.json'))&&current.version===staged.version);
  const pretty=value=>JSON.stringify(value,null,2)+'\n';
  const releases=JSON.parse(read('release-please-config.json'));
  releases.packages['.']['extra-files'].push({type:'json',path:'openapi.json',jsonpath:'$.info.version'});
  const checkFile='.github/workflows/check.yml';
  const workflow=read(checkFile);
  const checkout=workflow.match(/^      - uses: actions\/checkout@[a-f0-9]{40}.*$/m)?.[0];
  check(checkout && workflow.includes('name: Released core compatibility'));
  const ci=workflow.replace('name: Released core compatibility','name: Historical loader compatibility')+`
${checkout}
        with:
          repository: tader/switchboard
          ref: ${commit} # ${tag}
          path: .isolated-core
          persist-credentials: false
      - name: Install pinned isolated host dependencies
        working-directory: .isolated-core
        run: npm ci --ignore-scripts
      - name: Verify offline upgrade, profile approval and native events
        env:
          HERMES_TEST_CORE: \${{ github.workspace }}/.isolated-core
        run: node --test test/isolated.test.js
`;
  const existing=read('README.md');
  const connection=existing.indexOf('`profiles` is a nonsecret');
  const credentials=existing.indexOf('The plugin returns those values');
  const receipts=existing.indexOf('Receipts/events are scoped');
  const lifecycle=existing.indexOf('Connection deletion revokes pending nonces');
  const bounds=existing.indexOf('## Bounds and lifecycle');
  const end=existing.indexOf('`dispose()` aborts readers');
  check(connection>0 && credentials>connection && receipts>credentials && lifecycle>receipts && bounds>lifecycle && end>bounds);
  const docs=read('development/isolation/setup.md').replaceAll('CORE_RELEASE_TAG',tag)
    +'\n'+existing.slice(connection,credentials)
    +'Switchboard stores the keys encrypted and shares them with the approved gateway program. The isolated worker has no access to the keys. Use 1–16 distinct profiles and keys of 16–4096 visible ASCII characters each.\n\n'
    +existing.slice(receipts,lifecycle)
    +'Switchboard stops the gateway program on connection, credential or access changes. This may interrupt other collectors. Read the event page again to resume.\n\n'
    +existing.slice(bounds,end)
    +'The gateway program starts on first authorized use. Removal of access or a program change stops its process. Read saved receipts and inspect remote state before retrying interrupted work.\n';
  return new Map([[checkFile,ci],['README.md',docs],['release-please-config.json',pretty(releases)],
    ['openapi.json',pretty(reference)],['plugin.json',pretty(staged)]]);
}

if(import.meta.main){
  const [checkout,tag,commit,...extra]=process.argv.slice(2);
  check(checkout&&tag&&commit&&!extra.length);
  const core=resolve(checkout),root=resolve(import.meta.dirname,'..');
  const files=activationFiles(root,tag,commit);
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
  check(!git(root,'status','--porcelain') && !git(core,'status','--porcelain') &&
    git(core,'rev-parse','HEAD')===commit && git(core,'rev-parse',tag+'^{commit}')===commit &&
    'v'+JSON.parse(readFileSync(join(core,'package.json'),'utf8')).version===tag);
  execFileSync(process.execPath,['--test','test/isolated.test.js'],{
    cwd:root,env:{...process.env,HERMES_TEST_CORE:core},stdio:'inherit',
  });
  for(const [name,value] of files)writeFileSync(join(root,name),value,{flag:name==='openapi.json'?'wx':'w'});
  console.log('Activation candidate written. Review the diff before committing.');
}
