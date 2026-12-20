import test from 'node:test';
import assert from 'node:assert/strict';
import {isPostBlockingUploadFailure} from '../src/lib/posts/capture-failure.ts';

test('Post stays off only for preparation, size and storage failures', () => {
  for (const code of ['photoPreparationFailed', 'photoDecodeFailed', 'photoExportFailed', 'photoCanvasFailed', 'the_photo_is_too_large']) {
    assert.equal(isPostBlockingUploadFailure({state: 'failed', failure: {code}}), true, code);
  }
  assert.equal(isPostBlockingUploadFailure({state: 'failed', failureKind: 'storage', failure: {code: 'unknownFailure'}}), true, 'storage');
  assert.equal(isPostBlockingUploadFailure({state: 'failed', failure: {code: 'serverFailed'}}), false, 'dropped connection leaves Post on');
  assert.equal(isPostBlockingUploadFailure({state: 'failed', failure: {code: 'route_07c3267907ee'}}), false, 'server error leaves Post on');
  assert.equal(isPostBlockingUploadFailure({state: 'failed'}), false, 'failure without a code leaves Post on');
  assert.equal(isPostBlockingUploadFailure({state: 'uploading'}), false, 'uploading never blocks Post');
  assert.equal(isPostBlockingUploadFailure({state: 'uploaded'}), false, 'uploaded never blocks Post');
  assert.equal(isPostBlockingUploadFailure(undefined), false, 'no upload never blocks Post');
  assert.equal(isPostBlockingUploadFailure(null), false, 'null upload never blocks Post');
});
