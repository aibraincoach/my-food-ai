import test from 'node:test';
import assert from 'node:assert/strict';
import {sharedReturnTo, withSharedReturn, withReturnNotice, HOW_IT_WORKS_SECTIONS} from '../src/lib/auth/shared-return.ts';

test('How it works and its listed sections are safe return destinations', () => {
  for (const section of HOW_IT_WORKS_SECTIONS) {
    const target = '/how-it-works#' + section;
    assert.equal(sharedReturnTo(target), target);
    assert.equal(withSharedReturn('/sign-up', target), '/sign-up?returnTo=' + encodeURIComponent(target));
  }
  assert.equal(sharedReturnTo('/how-it-works'), '/how-it-works');
  assert.equal(withReturnNotice('/how-it-works'), '/how-it-works?notice=1');
  assert.equal(withReturnNotice('/how-it-works#trust'), '/how-it-works?notice=1#trust');
  assert.equal(withReturnNotice('/people/alice'), '/people/alice');
  assert.equal(withReturnNotice(null), null);
});

test('another site, //, an unknown section and script text are refused', () => {
  for (const bad of [
    'https://evil.invalid/how-it-works',
    '//evil.invalid/how-it-works',
    '/\\evil.invalid/how-it-works',
    '/how-it-works#unknown',
    '/how-it-works#',
    '/how-it-works#trust#method',
    '/how-it-works#trust" onclick="alert(1)',
    '/how-it-works#<script>alert(1)</script>',
    '/how-it-works#../admin',
    '/how-it-works?notice=1',
    '/how-it-works/',
    '/how-it-works/../admin',
    '/how-it-works #trust',
    '/how-it-works#trust%20',
    '/how-it-works#trust?x=1',
    '/how-it-works-evil',
  ]) assert.equal(sharedReturnTo(bad), null, bad);
});
