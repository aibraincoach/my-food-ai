import assert from 'node:assert/strict';
import test from 'node:test';
import {renderVerification} from '../scripts/format-verification.mjs';

test('an empty requirement list is explicit even when no checks have run',()=>{
  const report=renderVerification({requiredChecks:[],checks:{}});
  assert.equal(report,'## Verification\n\nThe run record lists no required checks.');
});

test('whitespace around a check name does not hide or duplicate its receipt',()=>{
  const focus={status:'passed',evidence:'focused.log'};
  const report=renderVerification({requiredChecks:['Focused tests ','Live check'],checks:{
    ' Focused tests':focus,
    'Test | review':{status:'skipped',reason:'Intentionally omitted'},
  }});
  assert.match(report,/\| Focused tests \| Passed \| focused\.log \|/);
  assert.match(report,/\| Live check \| Unverified \|/);
  assert.ok(report.includes('| Test \\| review (additional) | Skipped | Intentionally omitted |'));
  assert.throws(()=>renderVerification({requiredChecks:['Focused tests','Focused tests '],checks:{}}),/repeats a required check/);
  assert.throws(()=>renderVerification({requiredChecks:['Focused tests'],checks:{'Focused tests':focus,'Focused tests ':focus}}),/repeats Focused tests/);
});
