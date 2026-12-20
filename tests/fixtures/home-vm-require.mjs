import * as cancellationModule from '../../src/lib/cancellation.ts';
import {BrandMark} from '../../src/components/BrandMark.tsx';
import {recordServedMeals} from '../../src/lib/social/meal-statistics.ts';
import {readDiscoverMeals} from '../../src/lib/social/discover.ts';
import {readSocialCards,readSocialCardPage} from '../../src/lib/social/read.ts';
import * as cursor from '../../src/lib/posts/feed-cursor.ts';
import * as brand from '../../src/lib/brand.ts';
export const homeVmRequire=boundary=>name=>name==='@/lib/cancellation'?cancellationModule:name==='@/lib/brand'?brand:name==='@/components/BrandMark'?{BrandMark}:name==='@/lib/social/read'?{readSocialCards,readSocialCardPage}:name==='@/lib/social/discover'?{readDiscoverMeals}:name==='@/lib/social/meal-statistics'?{recordServedMeals}:name==='@/lib/posts/feed-cursor'?cursor:boundary(name);
