import { AsyncLocalStorage } from 'node:async_hooks';
import {MAX_ORIGINAL_PHOTO_BYTES} from '@/lib/media/photo-limits';
import {serviceMediaStore} from '@/lib/media/store/supabase-server';
import type {MediaStore} from '@/lib/media/store/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import {noteLoadedScreenPhoto} from '@/lib/moderation/photo-screen-context';

// One scope per claimed job, including prior reads and correction replays.
// Promises coalesce concurrent reads; the scope is discarded when the job ends.
const MAX_PHOTOS = 16;
const MAX_JOB_BYTES = 160 * 1024 * 1024;
type Download = Awaited<ReturnType<MediaStore['download']>>;
type Scope = { photos: Map<string, Promise<Download>>; bytes: number; mirrors: Map<string,Promise<void>> };
const photoScope = new AsyncLocalStorage<Scope>();
export function withJobPhotos<T>(run: () => Promise<T>): Promise<T> {
  return photoScope.run({ photos: new Map(), bytes: 0, mirrors: new Map() }, run);
}
export function loadPhoto(admin: SupabaseClient, path: string): Promise<Download> {
  const scope = photoScope.getStore();
  const existing = scope?.photos.get(path);
  if (existing) return existing;
  if (scope && scope.photos.size >= MAX_PHOTOS) throw Error('Job photo count exceeds the bounded photo loader.');
  const pending = (async () => {
    const store=process.env.MEDIA_WRITE_MODE==='r2-only'?await (await import('@/lib/media/store/write-server')).configuredR2MediaStore():serviceMediaStore(admin);
    const result = await store.download(path);
    if (result.data) {
      if (result.data.size > MAX_ORIGINAL_PHOTO_BYTES) throw Error('Job photo exceeds the upload size limit.');
      if (scope) {
        if (scope.bytes + result.data.size > MAX_JOB_BYTES) throw Error('Job photos exceed the bounded photo byte budget.');
        scope.bytes += result.data.size;
      }
      await noteLoadedScreenPhoto(path,result.data);
    }
    return result;
  })();
  scope?.photos.set(path, pending);
  return pending;
}

// A checkpoint is coalesced only inside one claimed job, never across jobs
// where new attachments may have appeared. Failed work is retried by the job.
export function coalescePhotoMirrorWork(postId:string,run:()=>Promise<void>):Promise<void> {
  const scope=photoScope.getStore();if(!scope)return run();
  const existing=scope.mirrors.get(postId);if(existing)return existing;
  const pending=run();scope.mirrors.set(postId,pending);return pending;
}
