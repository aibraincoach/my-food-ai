import test from 'node:test';
import assert from 'node:assert/strict';
import {photosInAttachmentScope,withAttachmentPhotoCutoff} from '../src/lib/pipeline/attachment-photo-scope.ts';

test('a claimed meal reads only its original and already queued photos', async () => {
  const calls = [];
  const query = {or(...args) {calls.push(args); return this;}};
  const cutoff = '2026-12-13T12:00:00.123457+00:00';
  assert.equal(photosInAttachmentScope(query), query);
  assert.deepEqual(calls, []);
  await withAttachmentPhotoCutoff(cutoff, async () => {
    await Promise.resolve();
    photosInAttachmentScope(query, 'post_media');
  });
  assert.deepEqual(calls, [[`attachment_added_at.is.null,attachment_added_at.lte.${cutoff}`, {referencedTable:'post_media'}]]);
  photosInAttachmentScope(query);
  assert.equal(calls.length, 1);
  assert.throws(() => withAttachmentPhotoCutoff('2026,or(true)', () => assert.fail()), /Invalid attachment/);
});
