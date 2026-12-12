import test from'node:test';import assert from'node:assert/strict';import{COCKTAIL_RECIPES,cocktailFromCaption}from'../src/lib/intake/cocktail-recipes.ts';
test('each reviewed recipe matches only the complete EN/JA caption and carries measured source facts',()=>{
 assert.equal(COCKTAIL_RECIPES.length,16);
 for(const r of COCKTAIL_RECIPES){for(const name of[r.name,r.ja,...r.aliases])assert.equal(cocktailFromCaption(name)?.recipe.id,r.id);assert.equal(r.checkedAt,'2026-12-01');assert.match(r.source,/^https:\/\//);for(const i of r.ingredients)assert.ok(i.amount===null||i.amount>0);}
 assert.equal(cocktailFromCaption('  ＭＡＲＧＡＲＩＴＡ  ')?.recipe.id,'margarita');assert.equal(cocktailFromCaption('もひーと')?.recipe.id,'mojito');assert.equal(cocktailFromCaption('ハイボール')?.recipe.id,'whisky-highball');
 for(const caption of['margaritas','margarita pizza','not margarita','I had a mojito','fruit cocktail sauce','Prawn cocktail with brown bread','Fruit cocktail','shrimp cocktail','Steak dinner and a cocktail','cocktail sausages','シーフードカクテル','フルーツカクテル'])assert.equal(cocktailFromCaption(caption),null);
});
test('unknown cocktails stay unknown instead of borrowing or inventing a recipe',()=>{for(const caption of['zombie cocktail','謎のカクテル','nebula cocktail']){assert.deepEqual(cocktailFromCaption(caption),{kind:'unknown',name:caption});assert.equal(cocktailFromCaption(caption,true),null,'photo posts retain ordinary analysis');}});

test('katakana ト and ヤ stay in unknown drink names while hiragana conjunctions retain ordinary analysis',()=>{
 for(const caption of ['ホットカクテル','マヤカクテル','トマトカクテル']){
  assert.deepEqual(cocktailFromCaption(caption),{kind:'unknown',name:caption});
  assert.equal(cocktailFromCaption(caption,true),null,'photo posts retain ordinary analysis');
 }
 for(const caption of ['ビールとカクテル','ワインやカクテル','ビール と カクテル','からあげとカクテル','びーるとカクテル','わいんやカクテル','gin and tonic and fries'])assert.equal(cocktailFromCaption(caption),null,caption);
});
