import type { JobHandler } from '@/lib/worker/handlers';
import { withPhotoScreening, type RecoveryPhoto } from '@/lib/moderation/photo-screen-context';
import { screenRemainingPhotos } from '@/lib/moderation/remaining-photos';
import { isUuid } from '@/lib/posts/items';

function recoveryPhotos(payload: Record<string,unknown>): RecoveryPhoto[] {
  const {photos,post_ownership,...extra}=payload;
  if (Object.keys(extra).length || (post_ownership!==undefined && typeof post_ownership!=='boolean') ||
      !Array.isArray(photos) || !photos.length || photos.length>8) throw Error('Invalid screen recovery payload');
  const seen=new Set<string>();
  return photos.map(photo=>{
    if (!photo || typeof photo!=='object' || Object.keys(photo).length!==3 ||
        !isUuid(photo.media_id) || !isUuid(photo.generation) || typeof photo.sha256!=='string' ||
        !/^[a-f0-9]{64}$/.test(photo.sha256) || seen.has(photo.media_id)) throw Error('Invalid screen recovery photo');
    seen.add(photo.media_id);
    return {media_id:photo.media_id,generation:photo.generation,sha256:photo.sha256};
  });
}

const screen:JobHandler=async(admin,job)=>{
  if (!job.post_id || process.env.MEDIA_READ_MODE!=='r2' || process.env.MEDIA_WRITE_MODE!=='r2-only') {
    throw Error('Screen recovery requires R2 reads and R2-only writes');
  }
  const photos=recoveryPhotos(job.payload);
  await withPhotoScreening(admin,job,()=>screenRemainingPhotos(admin),photos);
};
export default screen;
