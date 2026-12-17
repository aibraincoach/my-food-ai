// Comment count changes made in this browser since the meal page was rendered
// on the server. The shared meal page and the owner's meal page render
// MealReactions and MealReplies as siblings; the count travels through this
// store so a comment send or delete updates the icon count without a page
// refresh (a refresh renders the meal page again and counts as a served view).
type Listener = () => void;
const deltas = new Map<string, number>();
const listeners = new Map<string, Set<Listener>>();

export function commentCountDelta(postId: string): number {
  return deltas.get(postId) ?? 0;
}

export function subscribeCommentCount(postId: string, listener: Listener): () => void {
  let set = listeners.get(postId);
  if (!set) {
    set = new Set();
    listeners.set(postId, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (!set.size) {
      listeners.delete(postId);
      deltas.delete(postId);
    }
  };
}

export function resetCommentCountDelta(postId: string): void {
  if (!deltas.has(postId)) return;
  deltas.delete(postId);
  listeners.get(postId)?.forEach(listener => listener());
}

export function adjustCommentCount(postId: string, delta: number): void {
  if (!delta || !listeners.has(postId)) return;
  const next = (deltas.get(postId) ?? 0) + delta;
  if (next) deltas.set(postId, next);
  else deltas.delete(postId);
  listeners.get(postId)?.forEach(listener => listener());
}
