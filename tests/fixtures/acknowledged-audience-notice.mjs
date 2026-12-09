import assert from 'node:assert/strict';
import {ensurePublicAudienceNotice} from '../../src/lib/social/public-audience-notice.ts';
// Existing queue fixtures model an account that has already seen the notice.
// Keep the real gate and response validation, without introducing live requests.
export const acknowledgedAudienceNotice=audience=>ensurePublicAudienceNotice(audience,()=>assert.fail('Acknowledged account must not redisplay'),async()=>Response.json({needed:false,acknowledged:true}));
