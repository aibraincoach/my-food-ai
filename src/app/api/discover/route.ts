import {mealStatisticsViewer,recordServedMeals} from '@/lib/social/meal-statistics';
import {abortSignals} from '@/lib/cancellation';
import {createClient} from '@/lib/supabase/server';
import {engagementError, engagementHeaders} from '@/lib/social/engagement-route';
import {parseFeedCursor} from '@/lib/posts/feed-cursor';
import {forPage,takesUnfinished} from '@/lib/social/shared-numbers';
import {readDiscoverMeals, readDiscoverPeople} from '@/lib/social/discover';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const tab = params.get('tab') ?? 'meals';
  const before = params.get('before');
  if (tab !== 'meals' && tab !== 'people') return engagementError(400);
  if (before !== null) {
    try { parseFeedCursor(before); }
    catch { return engagementError(400); }
  }
  try {
    const db = await createClient(abortSignals.any([request.signal, abortSignals.timeout(8000)]));
    if (tab === 'people') return Response.json(await readDiscoverPeople(db, before), {headers: engagementHeaders});
    const viewer = mealStatisticsViewer(db);
    const page = await readDiscoverMeals(db, before, params.get('unfollowed') === '1');
    const data = {...page, items: forPage(page.items, takesUnfinished(params))};
    if (request.method==='GET'&&data.items.length) recordServedMeals(data.items.map(meal=>meal.id),await viewer);
    return Response.json(data, {headers: engagementHeaders});
  } catch {
    return engagementError(503);
  }
}
