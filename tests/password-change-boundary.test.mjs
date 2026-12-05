import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = new URL('../src/', import.meta.url);
function sourceFiles(directory) {
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(file) : /\.[cm]?[jt]sx?$/.test(entry.name) ? [file] : [];
  });
}
function passwordChanges(text, fileName) {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const calls = [];
  const aliases = new Set(['updateUser']);
  const isAccess = node => (ts.isPropertyAccessExpression(node) && node.name.text === 'updateUser') ||
    (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === 'updateUser');
  function collectAliases(node) {
    if (ts.isVariableDeclaration(node)) {
      if (ts.isIdentifier(node.name) && node.initializer && isAccess(node.initializer)) aliases.add(node.name.text);
      if (ts.isObjectBindingPattern(node.name)) for (const binding of node.name.elements) {
        const key = binding.propertyName ?? binding.name;
        if ((ts.isIdentifier(key) || ts.isStringLiteral(key)) && key.text === 'updateUser' && ts.isIdentifier(binding.name)) aliases.add(binding.name.text);
      }
    }
    ts.forEachChild(node, collectAliases);
  }
  collectAliases(source);
  function visit(node) {
    if (ts.isCallExpression(node) && (isAccess(node.expression) || (ts.isIdentifier(node.expression) && aliases.has(node.expression.text)))) {
      const argument = node.arguments[0];
      // Opaque/spread arguments may contain a password; do not silently exempt them.
      const properties = argument && ts.isObjectLiteralExpression(argument) ? argument.properties : null;
      const names = properties?.map(property => property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ? property.name.text : null);
      if (!names || names.includes(null) || names.includes('password')) {
        let owner = node.parent;
        while (owner && !ts.isFunctionDeclaration(owner) && !ts.isArrowFunction(owner) && !ts.isFunctionExpression(owner)) owner = owner.parent;
        calls.push({functionName: owner?.name?.text ?? null, currentPassword: names?.includes('current_password') ?? false});
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return calls;
}

test('password changes outside the recovery action explicitly send current_password', () => {
  const exempt = [];
  for (const file of sourceFiles(root.pathname)) {
    const relative = path.relative(root.pathname, file).split(path.sep).join('/');
    for (const call of passwordChanges(fs.readFileSync(file, 'utf8'), file)) {
      if (relative === 'lib/auth/password-reset.ts' && call.functionName === 'updatePassword') exempt.push(call);
      else assert.equal(call.currentPassword, true, relative + ': non-recovery updateUser must send current_password');
    }
  }
  // The real action's normal/stale/recovery sessions are exercised in password-recovery-gate.test.mjs.
  assert.equal(exempt.length, 1, 'only the existing recovery action is exempt');
});

// Scope: auth-js updateUser calls in app source. Admin scripts and raw HTTP are not app password-change paths today.
// Naming current_password does not verify its value; the real recovery action has separate behavioural tests.
test('password boundary recognises update arguments and property, element and aliased calls', () => {
  for (const value of ['{password}', '{password: next}', '{...attributes}', 'attributes']) {
    assert.equal(passwordChanges('client.auth.updateUser(' + value + ')', 'fixture.ts')[0].currentPassword, false);
  }
  assert.equal(passwordChanges('client.auth.updateUser({password, current_password})', 'fixture.ts')[0].currentPassword, true);
  assert.deepEqual(passwordChanges('client.auth.updateUser({data: {name: "fixture"}})', 'fixture.ts'), []);
  for (const expression of ["auth['updateUser']({password})", "auth[`updateUser`]({password})", 'const {updateUser} = auth; updateUser({password})',
    'const {updateUser: change} = auth; change({password})', 'const change = auth.updateUser; change({password})']) {
    const calls = passwordChanges(expression, 'fixture.ts');
    assert.equal(calls.length, 1, expression);
    assert.equal(calls[0].currentPassword, false, expression);
  }
});
