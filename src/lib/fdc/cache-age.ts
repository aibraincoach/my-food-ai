/** Cache answers expire; persisted meal nutrition and source identities do not. */
export const FDC_CACHE_TTL_MS=30*24*60*60*1000;
export function freshFdcCache(fetchedAt:unknown,now=Date.now()):boolean{
 if(typeof fetchedAt!=='string'||!Number.isFinite(now))return false;
 const fetched=Date.parse(fetchedAt);
 return Number.isFinite(fetched)&&fetched<=now&&now-fetched<FDC_CACHE_TTL_MS;
}
