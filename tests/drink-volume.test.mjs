import test from'node:test';import assert from'node:assert/strict';
import{photoDrinkVolume}from'../src/lib/intake/drink-volume.ts';

test('explicit ml accepts the observed parenthesized model text and existing forms without inferring volume',()=>{
 for(const [text,expected]of[
  ['1 slim can (330 ml, read from the can)',330],
  ['330 ml read from the can',330],['300 ml estimated from the photo',300],
  ['1 glass (250.5 mL, estimated from the photo)',251],['1 bottle (5000 ml)',5000],
  ['1 can',null],['330 g read from the can',null],['1 can (330 grams)',null],
  ['(-330 ml)',null],['(0 ml)',null],['(5001 ml)',null],['(Infinity ml)',null],
  ['(NaN ml)',null],['330 mlunknown',null],[null,null],[undefined,null]
 ])assert.equal(photoDrinkVolume(text),expected,String(text));
});
