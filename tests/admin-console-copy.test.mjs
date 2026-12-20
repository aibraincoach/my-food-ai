import test from 'node:test';
import assert from 'node:assert/strict';
import {consoleCopy,sectionCopyForLocale} from '../src/lib/admin/console-copy.ts';
import enMessages from '../messages/en.json' with {type: 'json'};
import jaMessages from '../messages/ja.json' with {type: 'json'};

test('console frame copy stays English while the Agent connections section follows the viewer', () => {
  assert.equal(consoleCopy.access, enMessages.adminConsole.access);
  const ja = sectionCopyForLocale('ja');
  assert.equal(ja.ownerAgentsHeading, jaMessages.adminConsole.ownerAgentsHeading);
  assert.equal(ja.ownerAgentsWarning, jaMessages.adminConsole.ownerAgentsWarning);
  assert.notEqual(ja.ownerAgentsHeading, enMessages.adminConsole.ownerAgentsHeading);
  for (const locale of ['en', 'en-US', 'fr', '']) {
    assert.equal(sectionCopyForLocale(locale).ownerAgentsHeading, enMessages.adminConsole.ownerAgentsHeading);
  }
  assert.equal(sectionCopyForLocale('ja-JP').ownerAgentsHeading, jaMessages.adminConsole.ownerAgentsHeading);
});
