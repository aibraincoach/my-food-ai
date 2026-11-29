import test from 'node:test';
import assert from 'node:assert/strict';
import {checkRecord, recordContradicts, recordKind} from '../src/lib/fdc/record-kind.ts';
for (const name of ['lemon drink', 'vitamin water', 'orange soda']) {
  for (const description of ['Fruit flavored drink, with high vitamin C', 'Fruit-flavored drink, with high vitamin C', 'Fruit flavor drink, with high vitamin C']) {
    test(`${name} can use ${description}`, () => {
      assert.equal(recordKind(description), 'drink');
      assert.equal(checkRecord(name, {description}).strong.length, 0);
      assert.equal(recordContradicts(name, {description}), false);
    });
  }
}
test('flavour does not override the named drink, even in a fruit category', () => {
  assert.equal(recordKind('Fruit flavored drink, with high vitamin C', 'Fruits and Fruit Juices'), 'drink');
});
for (const [name, description, foodCategory] of [
  ['vitamin water', 'Apples, raw', 'Fruits and Fruit Juices'],
  ['toast', 'Orange juice, raw', 'Fruits and Fruit Juices'],
  ['strawberries', 'Strawberry flavored milk', null],
  ['orange soda', 'Oranges, raw', 'Fruits and Fruit Juices'],
  ['lemon drink', 'Lemons, raw', 'Fruits and Fruit Juices'],
  ['salmon nigiri', 'Fish oil, salmon', 'Fats and Oils'],
  ['surf clam nigiri', 'Beverages, Clam and tomato juice, canned', 'Beverages'],
  ['thick toast', 'Milk shakes, thick chocolate', 'Dairy and Egg Products'],
]) test(`keeps rejecting ${description} for ${name}`, () => {
  assert(checkRecord(name, {description, category:foodCategory}).strong.some(s => s.startsWith('kind:')));
  assert.equal(recordContradicts(name, {description, foodCategory}), true);
});
test('citrus words count only as whole fruit words', () => {
  for (const word of ['lemon','lemons','lime','limes','yuzu','orange','oranges','grapefruit','mandarin']) assert.equal(checkRecord(word+' drink', {description:'Fruit flavored drink', category:'Beverages'}).strong.length, 0, word);
  for (const word of ['lemonish','limestone','yuzumix','orangeade','grapefruity','mandarinate']) assert(checkRecord(word+' chicken', {description:'Apples', category:'Fruits and Fruit Juices'}).strong.length>0, word);
});

test('flavour markers need a following product and whole words', () => {
  assert.equal(recordKind('Fruit flavor', 'Fruits and Fruit Juices'), 'fruit');
  assert.equal(recordKind('Unflavored fruit', 'Fruits and Fruit Juices'), 'fruit');
});

for (const name of ['lemon cake','lemon tart','lemon chicken','lemon rice','lime pie','lemon sauce','yuzu sauce']) {
  for (const description of ['Lemons, raw, without peel','Limes, raw','Grapefruit, raw','Oranges, canned, syrup pack']) {
    for (const foodCategory of [undefined,'Fruits and Fruit Juices']) test(`fruit is not ${name}: ${description}, category ${foodCategory ?? 'absent'}`, () => {
      assert.equal(recordContradicts(name, {description,foodCategory}), true);
    });
  }
}
for (const name of ['lemon tea','lemon drink','lemon water','lime soda','grapefruit soda','orange soda']) {
  for (const description of ['Lemons, raw, without peel','Limes, raw','Grapefruit, frozen','Oranges, canned, syrup pack','Oranges, dried']) {
    for (const foodCategory of [undefined,'Fruits and Fruit Juices']) test(`real fruit is not ${name}: ${description}, category ${foodCategory ?? 'absent'}`, () => {
      assert.equal(recordContradicts(name, {description,foodCategory}), true);
    });
  }
}
test('an unclassified flavored product retains category evidence', () => {
  assert.equal(recordKind('Coffee flavored liqueur', 'Beverages'), 'drink');
  assert.equal(recordKind('Coffee flavored liqueur'), null);
  assert.equal(recordContradicts('toast', {description:'Coffee flavored liqueur',foodCategory:'Beverages'}),true);
  assert.equal(recordContradicts('lemon drink', {description:'Fruit punch, alcoholic'}),false);
  assert.equal(recordKind('Lemon-butter sauce'), 'condiment');
});

for (const name of ['apple juice','mango smoothie','strawberry smoothie','banana shake']) {
  for (const description of ['Apples, raw','Mangos, raw','Strawberries, raw','Bananas, raw']) {
    for (const foodCategory of [undefined,'Fruits and Fruit Juices']) test(`non-citrus fruit proxy remains accepted: ${name}, ${description}, ${foodCategory ?? 'absent'}`, () => {
      assert.equal(recordContradicts(name, {description,foodCategory}), false);
    });
  }
}
test('a category-free preserved citrus noun is fruit', () => {
  assert.equal(recordKind('Preserved lemon'), 'fruit');
});
