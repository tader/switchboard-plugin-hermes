import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {resolve} from 'node:path';
import manifest from '../plugin.json' with {type:'json'};
import {activationFiles} from '../scripts/activate.js';
import {operations} from '../lib/operations.js';
import {staged} from '../scripts/stage.js';

test('release gate preserves every operation and pins the isolated CI checkout',()=>{
  const root=resolve(import.meta.dirname,'..');
  const sha='a'.repeat(40);
  assert.throws(()=>activationFiles(root,'main',sha));
  if(manifest.main==='isolated.js'){
    assert.deepEqual(manifest,staged);
    return;
  }
  const files=activationFiles(root,'v1.2.3',sha);
  assert.equal(JSON.parse(files.get('plugin.json')).main,'isolated.js');
  const spec=JSON.parse(files.get('openapi.json'));
  assert.deepEqual(Object.keys(spec.paths),operations.map(op=>'/operations/'+op.id));
  const workflow=files.get('.github/workflows/check.yml');
  assert.ok(workflow.includes('ref: '+sha+' # v1.2.3'));
  assert.ok(workflow.includes('HERMES_TEST_CORE: ${{ github.workspace }}/.isolated-core'));
  assert.ok(files.get('README.md').includes('Switchboard v1.2.3'));
  assert.ok(files.get('release-please-config.json').includes('$.info.version'));
});
