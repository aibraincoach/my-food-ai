import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {USDA_CANONICAL_NAMES} from '../src/lib/nutrition/usda-canonical-names.ts';

// Read the private display map without exporting presentation data to production.
test('canonical USDA IDs and translated nutrient-message IDs stay in parity', () => {
  const source=ts.createSourceFile('table.ts',fs.readFileSync('src/lib/nutrition/table.ts','utf8'),ts.ScriptTarget.Latest,true);
  let map;
  function visit(node) {
    if(ts.isVariableDeclaration(node)&&node.name.getText(source)==='nutrientMessages') {
      let value=node.initializer;
      while(value&&(ts.isAsExpression(value)||ts.isParenthesizedExpression(value)||ts.isSatisfiesExpression(value)))value=value.expression;
      assert.ok(value&&ts.isObjectLiteralExpression(value),'nutrientMessages must remain an explicit ID map');
      map=value;
    }
    ts.forEachChild(node,visit);
  }
  visit(source);
  assert.ok(map,'nutrientMessages map found');
  const display=map.properties.map(property=>{
    assert.ok(ts.isPropertyAssignment(property)&&(ts.isNumericLiteral(property.name)||ts.isStringLiteral(property.name))&&/^\d+$/.test(property.name.text),'each translated label has a numeric USDA ID');
    return Number(property.name.text);
  }).sort((a,b)=>a-b);
  const canonical=Object.keys(USDA_CANONICAL_NAMES).map(Number).sort((a,b)=>a-b);
  assert.deepEqual(display,canonical,'add or remove each nutrient ID in both maps; display translations remain separate from canonical identity');
});
