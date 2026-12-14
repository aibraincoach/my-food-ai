/** Which store serves media reads. Env only, no server imports, so shared
 * post readers can ask without pulling in server-only code. */
export function mediaReadsUseR2(): boolean {
  const mode = process.env.MEDIA_READ_MODE ?? 'supabase';
  if (mode === 'supabase') return false;
  if (mode === 'r2') return true;
  throw Error('Invalid media read mode');
}
