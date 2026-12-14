import {abortSignals} from '@/lib/cancellation';
import {MAX_ORIGINAL_PHOTO_BYTES,mediaTransferDeadlineMs} from '@/lib/media/photo-limits';
import type {SupabaseClient} from '@supabase/supabase-js';
import {isOwnedPhotoPath} from '@/lib/media/paths';
import {mediaDualWriteEnabled,serviceWriteMediaStore,mirrorLoadedOriginal,mirrorPrimaryCopy} from '@/lib/media/store/write-server';
import {feedPhotoPath,MAX_FEED_SOURCE_BYTES} from '@/lib/posts/feed-photo';
import {loadPhoto,coalescePhotoMirrorWork} from './photo-loader';
import {photoStillUploading} from '@/lib/media/upload-window';
import {ApiError,ioError} from '@/lib/worker/errors';

// Revision3 certifies all five widths; old three-width checkpoints are stale.
export const PHOTO_MIRROR_RECIPE='sharp-v3';
export async function ensureMirroredPostPhotos(admin:SupabaseClient,postId:string):Promise<void> {
  if(!mediaDualWriteEnabled())return;
  return coalescePhotoMirrorWork(postId,async()=>{
    const {data:photos,error,status}=await admin.from('post_media').select('id,storage_path,mirror_revision').eq('post_id',postId).eq('kind','photo').order('position').limit(17);
    if(error)throw ioError('Meal photo mirror state could not be read.',error,status);
    if(!photos?.length)return;
    if(photos.length>16)throw Error('Meal photo count exceeds the bounded mirror worker.');
    const pending=photos.filter(photo=>!new RegExp('^'+PHOTO_MIRROR_RECIPE+':[a-f0-9]{64}$').test(photo.mirror_revision??''));
    if(!pending.length)return;
    const {data:post,error:postError,status:postStatus}=await admin.from('posts').select('user_id,created_at').eq('id',postId).maybeSingle();
    if(postError)throw ioError('Meal photo mirror owner could not be read.',postError,postStatus);
    if(!post)throw Error('Meal photo mirror owner is missing.');
    const {buildPhotoVariants,photoVariantPath,PHOTO_VARIANT_WIDTHS,photoVariantSourceWidth,validatePhotoVariant}=await import('@/lib/media/photo-variants');
    const store=await serviceWriteMediaStore(admin);
    for(const photo of pending){
      if(!isOwnedPhotoPath(photo.storage_path,post.user_id,postId))throw Error('Meal photo mirror path does not belong to this meal.');
      const loaded=await loadPhoto(admin,photo.storage_path);
      if(loaded.error||!loaded.data){
        if(photoStillUploading(loaded.error,post.created_at))throw new ApiError(503,'','Meal photo mirror original is not readable yet; retrying.');
        throw ioError('Meal photo mirror original could not be read.',loaded.error,Number(loaded.error?.statusCode)||undefined);
      }
      const bytes=new Uint8Array(await loaded.data.arrayBuffer());
      const sha256=await mirrorLoadedOriginal(admin,photo.storage_path,bytes);
      if(!sha256)throw Error('Meal photo mirror mode changed during work.');
      // The browser uploads a .feed.jpg beside the original (the deleted-meals
      // list reads it); R2 needs it too before the checkpoint below.
      const feed=feedPhotoPath(photo.storage_path,post.user_id,postId);
      if(feed)await mirrorPrimaryCopy(admin,feed,{maxBytes:MAX_FEED_SOURCE_BYTES,signal:abortSignals.timeout(mediaTransferDeadlineMs(MAX_FEED_SOURCE_BYTES))});
      const sourceWidth=await photoVariantSourceWidth(bytes);
      let encoded:Awaited<ReturnType<typeof buildPhotoVariants>>|undefined;
      for(const width of PHOTO_VARIANT_WIDTHS){
        const key=photoVariantPath(photo.storage_path,width);
        // A prior attempt may have written primary copies with an older codec.
        // Those immutable primary bytes win; never regenerate over their key.
        const existing=await store.get(key,{maxBytes:MAX_ORIGINAL_PHOTO_BYTES,signal:abortSignals.timeout(mediaTransferDeadlineMs(MAX_ORIGINAL_PHOTO_BYTES))});
        let output:Uint8Array;
        if(existing.error){
          if(existing.error.kind!=='missing')throw ioError('Existing meal photo copy could not be read.',existing.error,Number(existing.error.statusCode)||undefined);
          encoded??=await buildPhotoVariants(bytes);
          output=encoded.find(variant=>variant.targetWidth===width)!.bytes;
        }else{
          output=new Uint8Array(await existing.data.arrayBuffer());
          await validatePhotoVariant(output,width,sourceWidth);
        }
        const result=await store.put(key,output,{contentType:'image/webp',cacheControl:'31536000',upsert:false});
        if(result.error)throw result.error;
      }
      // Each photo is a resumable checkpoint, after original and every copy
      // verified. A later job skips it, while model reads reuse loadPhoto's Blob.
      const saved=await admin.from('post_media').update({mirror_revision:PHOTO_MIRROR_RECIPE+':'+sha256}).eq('id',photo.id).eq('post_id',postId).eq('storage_path',photo.storage_path).select('id');
      if(saved.error)throw ioError('Meal photo mirror readiness could not be saved.',saved.error,saved.status);
      if(saved.data?.length!==1)throw Error('Meal photo changed during mirroring.');
    }
  });
}
