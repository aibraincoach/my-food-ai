import test from 'node:test';
import assert from 'node:assert/strict';
import {cameraVideoConstraints} from '../src/lib/media/camera.ts';
test('camera resolution is an ideal and explicit desktop device selection stays exact',()=>{
 assert.deepEqual(cameraVideoConstraints('environment'),{width:{ideal:2560},height:{ideal:1920},facingMode:'environment'});
 assert.deepEqual(cameraVideoConstraints('user','camera2'),{width:{ideal:2560},height:{ideal:1920},deviceId:{exact:'camera2'}});
});
