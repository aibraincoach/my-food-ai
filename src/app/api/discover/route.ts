import {engagementClient, engagementError, engagementHeaders} from '@/lib/social/engagement-route';
import {parsePublicCursor, readPublicFeed} from '@/lib/social/public-feed';

export async function GET(request: Request) {
  const db = await engagementClient(request);
  if (db instanceof Response) return db;
  const before = new URL(request.url).searchParams.get('before');
  if (before) {
    try { parsePublicCursor(before); }
    catch { return engagementError(400); }
  }
  try {
    return Response.json(await readPublicFeed(db, before, 'discover'), {headers: engagementHeaders});
  } catch {
    return engagementError(503);
  }
}
