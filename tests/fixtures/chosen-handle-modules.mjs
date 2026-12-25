import * as errorCodes from '../../src/lib/auth/error-codes.ts';
import * as sharedReturn from '../../src/lib/auth/shared-return.ts';
import * as handle from '../../src/lib/auth/handle.ts';
import * as firstProfile from '../../src/lib/auth/first-profile.ts';
import * as initialProfile from '../../src/lib/auth/initial-profile.ts';

// VM fixtures bind the production validator and profile writer together.
export const chosenHandleModules = {
  // These existing fixtures have no attribution cookie; dedicated attribution
  // tests exercise the actual cookie/RPC helper and verified Auth hook binding.
  '@/lib/sharing/attribution-auth':{captureAuthAttribution:async()=>{}},
  '@/lib/auth/shared-return':sharedReturn,
  '@/lib/auth/handle': handle,
  '@/lib/auth/error-codes':errorCodes,
  '@/lib/auth/first-profile': firstProfile,
  '@/lib/auth/initial-profile': initialProfile,
};
