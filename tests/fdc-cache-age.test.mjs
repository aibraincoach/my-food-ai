import test from 'node:test';import assert from 'node:assert/strict';
import {freshFdcCache,FDC_CACHE_TTL_MS} from '../src/lib/fdc/cache-age.ts';
test('30-day cache boundary is exclusive; missing, invalid and future dates are never reused',()=>{
 const now=Date.parse('2026-12-11T00:00:00Z');assert.equal(FDC_CACHE_TTL_MS,2592000000);
 assert.equal(freshFdcCache('2026-11-11T00:00:00.001Z',now),true);assert.equal(freshFdcCache('2026-11-11T00:00:00Z',now),false);
 for(const value of [undefined,null,0,'','bad-date','2026-12-11T00:00:00.001Z'])assert.equal(freshFdcCache(value,now),false);
 assert.equal(freshFdcCache('2026-12-11T00:00:00Z',now),true);assert.equal(freshFdcCache('2026-12-11T00:00:00Z',NaN),false);
});
