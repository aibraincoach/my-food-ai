import {serviceWriteMediaStore} from '@/lib/media/store/write-server';
import {AVATAR_VARIANTS,avatarStoragePath} from '@/lib/profile/avatar-url';
import {PHOTO_VARIANT_WIDTHS,photoVariantPath} from '@/lib/media/photo-variant-paths';
import {storedPhotoPaths} from '@/lib/posts/stored-photo-paths';
import type { JobHandler } from "@/lib/worker/handlers";
import { ApiError, ioError } from "@/lib/worker/errors";
import { isUuid } from "@/lib/posts/items";

const cleanup: JobHandler = async (admin, job) => {
  if (job.payload.avatar_media_id !== undefined) {
    const owner=job.payload.owner_id,mediaId=job.payload.avatar_media_id;
    if (job.post_id !== null || !isUuid(owner) || !isUuid(mediaId)) throw Error('Invalid avatar cleanup job.');
    const {data:profile,error,status}=await admin.from('profiles').select('avatar_media_id').eq('id',owner).maybeSingle();
    if(error)throw ioError('Avatar reference could not be checked.',error,status);
    if(profile?.avatar_media_id===mediaId)throw new ApiError(503,'','Avatar is still referenced.');
    // Derive the exact owned keys; never trust paths supplied by a job payload.
    const removed=await (await serviceWriteMediaStore(admin)).remove(AVATAR_VARIANTS.map(variant=>avatarStoragePath(owner,mediaId,variant)));
    if(removed.error)throw removed.error;
    return;
  }
  const { owner_id: owner, deleted_post_id: postId, paths } = job.payload;
  if (job.post_id !== null || !isUuid(owner) || !isUuid(postId) || !Array.isArray(paths)) throw new Error("Invalid media cleanup job.");
  const prefix = `${owner}/${postId}`;
  const validPath = (path: unknown): path is string => typeof path === "string" && path.startsWith(`${prefix}/`) && !path.split("/").includes("..");
  if (!paths.every(validPath)) throw new Error("Invalid media cleanup paths.");
  if(job.payload.exact===true){
    if(isUuid(job.payload.removed_media_id)){
      if(paths.length!==2||!paths.every(path=>new RegExp(`^${prefix}/[0-9]+(?:[.]feed)?[.]jpg$`).test(path))||!paths.some(path=>!path.endsWith('.feed.jpg')&&paths.includes(path.replace(/\.jpg$/,'.feed.jpg'))))throw Error('Invalid removed-photo cleanup.');
      const {data:claimed,error:claimError,status:claimStatus}=await admin.from('post_media').select('id').or(`id.eq.${job.payload.removed_media_id},storage_path.in.(${paths.join(',')})`).limit(1);
      if(claimError)throw ioError('Removed photo references could not be checked.',claimError,claimStatus);
      if(claimed?.length)return;
      const masks=job.payload.mask_paths??[];
      if(!Array.isArray(masks)||!masks.every(mask=>typeof mask==='string'&&new RegExp(`^${prefix}/masks/(?:[a-f0-9-]{36}/)?[0-9]+[.]png$`).test(mask)))throw Error('Invalid removed-photo masks.');
      const {error}=await (await serviceWriteMediaStore(admin)).remove([...paths, ...storedPhotoPaths(paths.find(path => !path.endsWith('.feed.jpg'))!), ...PHOTO_VARIANT_WIDTHS.map(width=>photoVariantPath(paths.find(path => !path.endsWith('.feed.jpg'))!,width))]);
      if(error)throw ioError('Removed photo could not be deleted.',error);
      if(masks.length){
        const {data:rebuilt,error:readError,status:readStatus}=await admin.from('jobs').select('id').eq('post_id',postId).eq('payload->>removed_media_id',job.payload.removed_media_id).eq('payload->>removal_rebuilt','true').limit(1);
        if(readError)throw ioError('Removed photo rebuild could not be checked.',readError,readStatus);
        if(!rebuilt?.length)throw new ApiError(503,'','Removed-photo masks await committed rebuild.');
        const {error:maskError}=await (await serviceWriteMediaStore(admin)).remove(masks);
        if(maskError)throw ioError('Removed photo masks could not be deleted.',maskError);
      }
      return;
    }
    // Added photos reserve only these two destinations before copying. Never
    // list or remove the rest of an existing meal's directory.
    if(!isUuid(job.payload.attachment_id)||paths.length!==2||!paths.every(path=>new RegExp(`^${prefix}/[0-9]+(?:[.]feed)?[.]jpg$`).test(path)))throw Error("Invalid attachment cleanup.");
    const {data:reservation,error:reservationError,status:reservationStatus}=await admin.from("post_photo_attachments").select("target_path,cleanup_job_id").eq("id",job.payload.attachment_id).eq("post_id",postId).eq("user_id",owner).maybeSingle();
    if(reservationError)throw ioError("Attachment cleanup could not be checked.",reservationError,reservationStatus);
    if(!reservation||reservation.cleanup_job_id!==job.id||!paths.includes(reservation.target_path)||!paths.includes(reservation.target_path.replace(/\.jpg$/,'.feed.jpg')))throw Error("Attachment cleanup does not match its reservation.");
    const {data:claimed,error:claimError,status:claimStatus}=await admin.from("post_media").select("storage_path").in("storage_path",paths);
    if(claimError)throw ioError("Attached media could not be checked.",claimError,claimStatus);
    if(claimed?.length)return;
    const {error}=await (await serviceWriteMediaStore(admin)).remove(paths);
    if(error)throw ioError("Unattached photo copies could not be removed.",error);
    return;
  }
  // A staged upload may have become a committed pack photo. Never delete a claimed stage.
  // Issued upload URLs expire after two hours; staged cleanup is delayed for three hours.
  const { data: claimed, error: claimError, status: claimStatus } = await admin.from("post_media")
    .select("id").like("storage_path", `${prefix}/%`).limit(1);
  if (claimError) throw ioError("Media references could not be checked.", claimError, claimStatus);
  if (claimed?.length) return;
  const bucket = await serviceWriteMediaStore(admin);
  const pending = new Set<string>(paths);
  // Also discover generated card versions/copies not referenced by post_media.
  // Finish listing before deleting, so listing cannot skip removed objects.
  const walk = async (directory: string) => {
    let cursor: string | undefined;
    do {
      const { data, error } = await bucket.list(directory, { limit: 100, cursor });
      if (error) throw ioError("Discarded meal media could not be listed.", error);
      for (const entry of data.entries) {
        const path = `${directory}/${entry.name}`;
        if (!validPath(path)) throw new Error("Invalid stored media path.");
        if (!entry.directory) pending.add(path); else await walk(path);
      }
      cursor = data.nextCursor ?? undefined;
    } while (cursor);
  };
  await walk(prefix);
  const all = [...pending];
  for (let index = 0; index < all.length; index += 100) {
    const { error } = await bucket.remove(all.slice(index, index + 100));
    if (error) throw ioError("Discarded meal media could not be removed.", error);
  }
  // An expired ordinary-upload stage has no post and no reason to retain its
  // caption/location manifest after every object has been removed. Pack stages
  // have no such row. A published tombstone or a claimed photo is never deleted.
  const { error: draftError, status: draftStatus } = await admin.from("post_upload_drafts").delete()
    .eq("id", postId).eq("user_id", owner).eq("published", false);
  if (draftError) throw ioError("Discarded upload draft could not be removed.", draftError, draftStatus);
};
export default cleanup;
