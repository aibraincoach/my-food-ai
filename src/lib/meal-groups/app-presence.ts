/** Round 106 §2 / §8: do not send the group-question push while the app is open. Matches claim_due_meal_group_notification interval '90 seconds'. */
export const APP_OPEN_HEARTBEAT_MS = 90_000;

export function isAppOpenForNotify(appOpenAt: string | null | undefined, nowMs = Date.now(), windowMs = APP_OPEN_HEARTBEAT_MS): boolean {
  if (!appOpenAt) return false;
  const at = Date.parse(appOpenAt);
  if (!Number.isFinite(at)) return false;
  return nowMs - at <= windowMs;
}