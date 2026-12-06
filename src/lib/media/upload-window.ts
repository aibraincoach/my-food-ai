// A post with photos parks its analyze job for this long, so no worker tick claims it while the client is
// still uploading. If the client never confirms the uploads, the job runs after the delay.
export const UPLOAD_PARK_MS = 120_000;

// A photo that is still missing this long after the post was created is treated as the upload still in flight
// (retried with backoff). It always outlasts the parking delay, so a job released by the fallback still gets
// a full minute of retries, and it is derived from it so the two can never drift apart.
export const UPLOAD_GRACE_MS = UPLOAD_PARK_MS + 60_000;

// "Object not found" from storage (any status the SDK reports it under), within the grace period after creation.
export function photoStillUploading(error: unknown, createdAt: string | undefined, now = Date.now()): boolean {
  const fields = typeof error === "object" && error !== null ? error as { message?: unknown; statusCode?: unknown; error?: unknown } : {};
  // The SDK reports a missing object by message, by "404" in statusCode, or as error "not_found", depending on version.
  const missing = /not found/i.test(String(fields.message ?? "")) || String(fields.statusCode ?? "") === "404" || String(fields.error ?? "") === "not_found";
  const created = createdAt ? Date.parse(createdAt) : NaN;
  return missing && Number.isFinite(created) && now - created >= 0 && now - created < UPLOAD_GRACE_MS;
}
