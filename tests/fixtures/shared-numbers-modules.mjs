// #2019: the real rule for a shared meal's numbers, and plain stand-ins for its small components.
import * as rule from '../../src/lib/social/shared-numbers.ts';
const parts={SharedNumbersBox:'shared-numbers',CaptionTile:'caption-tile',PendingPhoto:'pending-photo'};
export const sharedNumbersModules={
 '@/lib/social/shared-numbers':rule,'./shared-numbers':rule,'./SharedNumbers':parts,'@/components/social/SharedNumbers':parts,
 './use-shared-card':{useSharedCard:card=>({card,element:{current:null}})},
};
