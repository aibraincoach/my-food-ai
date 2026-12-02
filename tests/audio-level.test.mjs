import test from 'node:test';
import assert from 'node:assert/strict';
import {audioRms,audioLevelBars,hasAudibleAudio,SILENCE_RMS} from '../src/lib/audio/level.ts';

test('silence and sub-floor audio stay at rest; speech rises through five bars',()=>{
 assert.equal(audioRms(new Float32Array(128)),0);
 assert.equal(audioLevelBars(audioRms(new Float32Array(128).fill(SILENCE_RMS/2))),0);
 assert.equal(audioLevelBars(.01),2);
 assert.equal(audioLevelBars(.1),4);
 assert.equal(audioLevelBars(1),5);
 assert.equal(audioLevelBars(NaN),0);
});
test('no audio is rejected; a captured tone passes even without a UI frame',()=>{
 assert.equal(hasAudibleAudio([]),false);
 assert.equal(hasAudibleAudio([new Float32Array(4096)]),false);
 assert.equal(hasAudibleAudio([new Float32Array(4096).fill(SILENCE_RMS/2)]),false);
 const tone=Float32Array.from({length:4096},(_,i)=>Math.sin(i/8)*.05);
 assert.equal(hasAudibleAudio([tone]),true);
 assert.equal(hasAudibleAudio([new Float32Array(4096),tone,new Float32Array(4096)]),true);
 assert.equal(audioLevelBars(audioRms(tone))>0,true);
 assert.equal(audioLevelBars(audioRms(new Float32Array(4096))),0,'meter returns to rest after tone');
});
