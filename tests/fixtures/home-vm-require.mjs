import * as cancellationModule from '../../src/lib/cancellation.ts';
import {BrandMark} from '../../src/components/BrandMark.tsx';
import {readSocialCards} from '../../src/lib/social/read.ts';
import {readDiscoverCards} from '../../src/lib/social/discover-read.ts';
import * as cursor from '../../src/lib/posts/feed-cursor.ts';
import * as brand from '../../src/lib/brand.ts';
export const homeVmRequire=boundary=>name=>name==='@/lib/cancellation'?cancellationModule:name==='@/lib/brand'?brand:name==='@/components/BrandMark'?{BrandMark}:name==='@/lib/social/read'?{readSocialCards}:name==='@/lib/social/discover-read'?{readDiscoverCards}:name==='@/lib/posts/feed-cursor'?cursor:boundary(name);
