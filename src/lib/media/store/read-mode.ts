/** Which store serves media reads. Env only, no server imports, so shared
 * post readers can ask without pulling in server-only code. */
export function mediaReadsUseR2(): boolean {
  const mode = process.env.MEDIA_READ_MODE ?? 'supabase';
  if (mode === 'supabase') return false;
  if (mode === 'r2') {
    if (!['dual','r2-only'].includes(process.env.MEDIA_WRITE_MODE??'')) throw Error('R2 media read mode requires dual or r2-only media writes');
    return true;
  }
  throw Error('Invalid media read mode');
}
