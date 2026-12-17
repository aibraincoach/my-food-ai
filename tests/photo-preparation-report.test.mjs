import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {CaptureFailureError, isPhotoPreparationFailure} from '../src/lib/posts/capture-failure.ts';

const owner = '11111111-1111-4111-8111-111111111111';
const file = new File(['invalid photo'], 'private-name.heic', {type:'image/heic'});
const failure = new CaptureFailureError({code:'photoDecodeFailed',values:{name:file.name}});
const failEncode = async () => { throw failure; };
const noUpload = async () => assert.fail('preparation failure reached an upload request');

function load(source, dependencies, globals = {}) {
  const {outputText} = ts.transpileModule(source, {compilerOptions:{
    jsx:ts.JsxEmit.ReactJSX, module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022,
  }});
  const exports = {};
  vm.runInNewContext(outputText, {exports, crypto, Blob, DOMException, FormData,
    URL:{createObjectURL:()=>'blob:preview',revokeObjectURL(){}}, require(name) {
      return dependencies[name] ?? {};
    }, ...globals});
  return exports;
}

function loadHandler(path, name, globals) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler;
  function find(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) handler = node.initializer?.getText(source);
    ts.forEachChild(node, find);
  }
  find(source);
  assert.ok(handler);
  return load('exports.run = (' + handler + ');', {}, globals).run;
}

function fixture() {
  const rows = [];
  const reporter = load(readFileSync('src/lib/posts/upload-failure.ts', 'utf8'), {
    './capture-failure': {isPhotoPreparationFailure},
    '@/lib/supabase/client': {createClient:() => ({
      auth:{getSession:async()=>({data:{session:{user:{id:owner}}}})},
      from(table) {
        assert.equal(table, 'upload_failures');
        return {insert:async row=>rows.push(JSON.parse(JSON.stringify(row)))};
      },
    })},
  });
  return {rows, reporter};
}

async function assertReceipt(rows, kind) {
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(rows, [{
    user_id:owner, post_id:null, kind, stage:'encode', status:null,
    detail:'photoDecodeFailed', bytes:file.size, mime:file.type, user_agent:null,
  }]);
}

test('new-meal preparation reports the failing file rather than an earlier selected photo', async () => {
  const {rows, reporter} = fixture();
  const {PostUploadDraft} = load(readFileSync('src/lib/posts/create.ts', 'utf8'), {
    '@/lib/posts/capture-failure': {CaptureFailureError},
    './upload-failure': reporter,
  });
  const earlier = new File(['earlier'], 'earlier.png', {type:'image/png'});
  const draft = new PostUploadDraft(async selected => {
    if (selected === file) return failEncode();
    return {};
  }, noUpload);
  await assert.rejects(draft.stage('meal', [earlier,file], null, null), error=>error===failure);
  await assertReceipt(rows, 'new-meal');
});

test('label scan records encoding failures before requesting storage or recognition', async () => {
  const {rows, reporter} = fixture();
  const {PackPhotoUpload} = load(readFileSync('src/lib/media/pack-photo-upload.ts', 'utf8'), {
    '@/lib/posts/capture-failure':{CaptureFailureError},
    '@/lib/posts/upload-failure':reporter,
  });
  const readLabelFile = loadHandler('src/components/CaptureSheet.tsx', 'readLabelFile', {
    setLabelState(){},setError(){},setPackPhoto(){},packPhotoRef:{},mountedRef:{current:false},
    labelUploadRef:{current:new PackPhotoUpload(failEncode,noUpload)},
    labelPhotoRef:{},fetch:noUpload,
  });
  await readLabelFile(file);
  await assertReceipt(rows, 'label');
});

test('profile photo preparation records the failure without sending the upload', async () => {
  const {rows, reporter} = fixture();
  const upload = loadHandler('src/components/ProfileAvatarControl.tsx', 'upload', {
    setBusy(){},setError(){},reencodeOriginal:failEncode,fetch:noUpload,CaptureFailureError,
    DisplayError:class extends Error {},captureFailureText:()=>'',tf(){},
    prepareReportedPhoto:reporter.prepareReportedPhoto,
  });
  await upload(file);
  await assertReceipt(rows, 'profile-photo');
});
