import {BrandMark} from '../../src/components/BrandMark.tsx';
import {readSocialCards} from '../../src/lib/social/read.ts';
import * as cursor from '../../src/lib/posts/feed-cursor.ts';
export const homeVmRequire=boundary=>name=>name==='@/components/BrandMark'?{BrandMark}:name==='@/lib/social/read'?{readSocialCards}:name==='@/lib/posts/feed-cursor'?cursor:boundary(name);
