import test from 'node:test';import assert from 'node:assert/strict';
import {hasPrivatePersonFact} from './fixtures/admin-http-response-facts.mjs';
test('routing-only Flight payload cannot satisfy the runtime private detail predicate',()=>{
 const id='00000000-0000-4000-8000-000000000001',email='owned-synthetic@example.invalid';
 const routingOnly=JSON.stringify(['',{children:[['id',id,'d'],{}]}]);
 assert.equal(routingOnly.includes(id),true);assert.equal(hasPrivatePersonFact(routingOnly,email),false);
 assert.equal(hasPrivatePersonFact(JSON.stringify({detail:{email}}),email),true);
 assert.equal(hasPrivatePersonFact(routingOnly,''),false);assert.equal(hasPrivatePersonFact(routingOnly,undefined),false);
});
