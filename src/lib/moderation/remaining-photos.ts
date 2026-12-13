import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {remainingScreenPhotos} from './photo-screen-context';
import {loadPhoto,releaseLoadedPhotos} from '@/lib/pipeline/photo-loader';
import {identifyItems} from '@/lib/meta/spark';
import {isOwnedPhotoPath} from '@/lib/media/paths';
import {ioError} from '@/lib/worker/errors';

/** Recipes and idempotent nutrition retries may not need food identification.
 * Screen only their still-unobserved current photos; never rewrite food rows. */
export async function screenRemainingPhotos(admin: SupabaseClient): Promise<void> {
  const pending=remainingScreenPhotos();
  if (!pending?.paths.length) return;
  const {data:post,error,status}=await admin.from('posts').select('user_id').eq('id',pending.postId).maybeSingle();
  if (error) throw ioError('Pending photo owner could not be read.',error,status);
  if (!post) throw Error('Pending photo meal is unavailable');
  for (let offset=0;offset<pending.paths.length;offset+=8) {
    await releaseLoadedPhotos();
    const photos: Uint8Array[]=[];
    for (const path of pending.paths.slice(offset,offset+8)) {
      if (!isOwnedPhotoPath(path,post.user_id,pending.postId)) throw Error('Pending photo does not belong to this meal');
      const {data,error}=await loadPhoto(admin,path);
      if (error||!data) throw ioError('Pending photo could not be opened.',error,503);
      photos.push(new Uint8Array(await data.arrayBuffer()));
    }
    // Its food output is deliberately discarded. The same reviewed identify
    // boundary commits safety evidence for the exact photos supplied here.
    await identifyItems(photos[0],'image/jpeg',null,[],'',photos.slice(1));
  }
}
