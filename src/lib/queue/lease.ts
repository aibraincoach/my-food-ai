import { ioError } from "@/lib/worker/errors";
import type { SupabaseClient } from "@supabase/supabase-js";

// A killed function never releases its lease, so the lease is short and the
// running worker keeps it alive with a heartbeat.
export const LEASE_TTL_SECONDS = 60;
export const LEASE_HEARTBEAT_MS = 20_000;
// A lease older than its TTL is reclaimable inside try_acquire_worker_lease.
export async function tryAcquireLease(
  admin: SupabaseClient,
  holder: string,
  ttlSeconds = 300
): Promise<boolean> {
  const { data, error, status } = await admin.rpc("try_acquire_worker_lease", {
    p_holder: holder,
    ttl_seconds: ttlSeconds,
  });
  if (error) throw ioError(`acquire lease failed: ${error.message}`, error, status);
  return data === true;
}

export async function releaseLease(admin: SupabaseClient, holder: string): Promise<void> {
  const { error, status } = await admin.rpc("release_worker_lease", { p_holder: holder });
  if (error) throw ioError(`release lease failed: ${error.message}`, error, status);
}

export async function renewLease(
  admin: SupabaseClient,
  holder: string,
  ttlSeconds = 300
): Promise<void> {
  const { data, error, status } = await admin.rpc("renew_worker_lease", {
    p_holder: holder, ttl_seconds: ttlSeconds,
  });
  if (error) throw ioError(`renew lease failed: ${error.message}`, error, status);
  if (data !== true) throw ioError("Worker lease is no longer held.", null);
}

/** The worker slot (1 or 2) this holder has and that has not expired, or null. */
export async function activeLeaseSlot(admin: SupabaseClient, holder: string): Promise<number | null> {
  const { data, error, status } = await admin
    .from("worker_lease")
    .select("id")
    .eq("holder", holder)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) throw ioError(`read lease failed: ${error.message}`, error, status);
  return data?.id ?? null;
}
