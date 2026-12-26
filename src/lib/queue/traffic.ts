import type { SupabaseClient } from "@supabase/supabase-js";

// The one rule for waiting work: queued and due. A job that is not due yet (a photo-stage cleanup
// runs three hours later) is not waiting. The tick wake decision reads this.
export function countDueQueued(admin: SupabaseClient) {
  return admin.from("jobs").select("id", { count: "exact", head: true }).lte("run_after", new Date().toISOString()).eq("status", "queued");
}