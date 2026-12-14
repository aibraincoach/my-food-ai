import {isOwnedPhotoPath} from '@/lib/media/paths';
import {serviceWriteMediaStore} from '@/lib/media/store/write-server';
import {AVATAR_STORED_VARIANTS,avatarStoragePath} from '@/lib/profile/avatar-url';
import {removedPhotoPaths} from '@/lib/posts/stored-photo-paths';
import type { JobHandler } from "@/lib/worker/handlers";
import { ApiError, ioError } from "@/lib/worker/errors";
import { isUuid } from "@/lib/posts/items";

const maskName = /^(?:[a-f0-9-]{36}\/){0,2}[0-9]+[.]png$/;

async function removeUnreferencedMasks(admin: Parameters<JobHandler>[0], paths: string[]) {
  for (let index = 0; index < paths.length; index += 100) {
    const batch = paths.slice(index, index + 100);
    const {data, error, status} = await admin.rpc('referenced_rebuild_masks', {p_paths: batch});
    if (error) throw ioError('Mask references could not be checked.', error, status);
    if (!Array.isArray(data) || data.some(path => !batch.includes(path))) throw Error('Invalid mask reference result.');
    const unused = batch.filter(path => !data.includes(path));
    if (!unused.length) continue;
    const result = await (await serviceWriteMediaStore(admin,true)).remove(unused);
    if (result.error) throw ioError('Retired masks could not be deleted.', result.error);
  }
}

const cleanup: JobHandler = async (admin, job) => {
  if(job.payload.r2_primary_sweep!==undefined){
    if(job.post_id!==null||job.payload.r2_primary_sweep!==true
      ||Object.keys(job.payload).some(key=>key!=='r2_primary_sweep'&&key!=='post_ownership')
      ||('post_ownership' in job.payload&&typeof job.payload.post_ownership!=='boolean'))throw Error('Invalid primary staging sweep');
    await (await import('@/lib/media/store/retire-primary-server')).sweepPrimaryStaging(admin);return;
  }
  if (job.payload.avatar_media_id !== undefined) {
    const owner=job.payload.owner_id,mediaId=job.payload.avatar_media_id;
    if (job.post_id !== null || !isUuid(owner) || !isUuid(mediaId)) throw Error('Invalid avatar cleanup job.');
    const {data:profile,error,status}=await admin.from('profiles').select('avatar_media_id').eq('id',owner).maybeSingle();
    if(error)throw ioError('Avatar reference could not be checked.',error,status);
    if(profile?.avatar_media_id===mediaId)throw new ApiError(503,'','Avatar is still referenced.');
    // Derive the exact owned keys; never trust paths supplied by a job payload.
    const removed=await (await serviceWriteMediaStore(admin,true)).remove(AVATAR_STORED_VARIANTS.map(variant=>avatarStoragePath(owner,mediaId,variant)));
    if(removed.error)throw removed.error;
    return;
  }
  const {owner_id: owner, deleted_post_id: postId, paths, retire_mask_paths: retire, rebuild_mask_job_id: rebuild} = job.payload;
  if (job.post_id !== null || !isUuid(owner) || !isUuid(postId)) throw Error('Invalid media cleanup job.');
  const prefix = `${owner}/${postId}`;
  const maskPrefix = `${prefix}/masks/`;
  const validMask = (path: unknown): path is string => typeof path === 'string' &&
    path.startsWith(maskPrefix) && maskName.test(path.slice(maskPrefix.length));

  if (retire !== undefined || rebuild !== undefined) {
    const candidates = retire === undefined ? [] : retire;
    if (!Array.isArray(candidates) || !candidates.every(validMask)) throw Error('Invalid retired masks.');
    if (rebuild === undefined) {
      await removeUnreferencedMasks(admin, candidates);
      return;
    }
    if (!isUuid(rebuild)) throw Error('Invalid rebuild mask job.');
    const store = await serviceWriteMediaStore(admin,true);
    const owned = `${maskPrefix}${rebuild}`;
    const archived = new Set<string>(candidates);
    const directories = [owned],seenDirectories=new Set([owned]);
    let pages = 0;
    for (const directory of directories) {
      let cursor: string | undefined;
      do {
        if (++pages > 100) throw Error('Rebuild mask listing exceeded its bound.');
        const {data,error} = await store.list(directory,{limit:100,cursor});
        if (error) throw ioError('Rebuild mask paths could not be listed.',error);
        for (const entry of data.entries) {
          const path = `${directory}/${entry.name}`;
          if (entry.directory && directory === owned && isUuid(entry.name)){if(!seenDirectories.has(path)){seenDirectories.add(path);directories.push(path);}}
          else if (!entry.directory && validMask(path)) archived.add(path);
        }
        cursor = data.nextCursor ?? undefined;
      } while (cursor);
    }
    await removeUnreferencedMasks(admin, [...archived]);
    return;
  }

  if (!Array.isArray(paths)) throw Error('Invalid media cleanup paths.');
  const validPath = (path: unknown): path is string => typeof path === "string" && path.startsWith(`${prefix}/`) && !path.split("/").includes("..");
  if (!paths.every(validPath)) throw new Error("Invalid media cleanup paths.");
  if(job.payload.exact===true){
    const original = paths.find(path => isOwnedPhotoPath(path,owner,postId));
    const paired = paths.length === 2 && original && paths.includes(original.replace(/\.jpg$/,'.feed.jpg'));
    if(isUuid(job.payload.removed_media_id)){
      if(!paired)throw Error('Invalid removed-photo cleanup.');
      const {data:claimed,error:claimError,status:claimStatus}=await admin.from('post_media').select('id').or(`id.eq.${job.payload.removed_media_id},storage_path.in.(${paths.join(',')})`).limit(1);
      if(claimError)throw ioError('Removed photo references could not be checked.',claimError,claimStatus);
      if(claimed?.length)return;
      const masks=job.payload.mask_paths??[];
      if(!Array.isArray(masks)||!masks.every(validMask))throw Error('Invalid removed-photo masks.');
      const {error}=await (await serviceWriteMediaStore(admin,true)).remove([...paths, ...removedPhotoPaths(original)]);
      if(error)throw ioError('Removed photo could not be deleted.',error);
      if(masks.length){
        const {data:rebuilt,error:readError,status:readStatus}=await admin.from('jobs').select('id').eq('post_id',postId).eq('payload->>removed_media_id',job.payload.removed_media_id).eq('payload->>removal_rebuilt','true').limit(1);
        if(readError)throw ioError('Removed photo rebuild could not be checked.',readError,readStatus);
        if(!rebuilt?.length)throw new ApiError(503,'','Removed-photo masks await committed rebuild.');
        await removeUnreferencedMasks(admin,masks);
      }
      return;
    }
    // Added photos reserve only these two destinations before copying. Never
    // list or remove the rest of an existing meal's directory.
    if(!isUuid(job.payload.attachment_id)||!paired)throw Error("Invalid attachment cleanup.");
    const {data:reservation,error:reservationError,status:reservationStatus}=await admin.from("post_photo_attachments").select("target_path,cleanup_job_id").eq("id",job.payload.attachment_id).eq("post_id",postId).eq("user_id",owner).maybeSingle();
    if(reservationError)throw ioError("Attachment cleanup could not be checked.",reservationError,reservationStatus);
    if(!reservation||reservation.cleanup_job_id!==job.id||!paths.includes(reservation.target_path)||!paths.includes(reservation.target_path.replace(/\.jpg$/,'.feed.jpg')))throw Error("Attachment cleanup does not match its reservation.");
    const {data:claimed,error:claimError,status:claimStatus}=await admin.from("post_media").select("storage_path").in("storage_path",paths);
    if(claimError)throw ioError("Attached media could not be checked.",claimError,claimStatus);
    if(claimed?.length)return;
    const {error}=await (await serviceWriteMediaStore(admin,true)).remove(paths);
    if(error)throw ioError("Unattached photo copies could not be removed.",error);
    return;
  }
  // A staged upload may have become a committed pack photo. Never delete a claimed stage.
  // Issued upload URLs expire after two hours; staged cleanup is delayed for three hours.
  const { data: claimed, error: claimError, status: claimStatus } = await admin.from("post_media")
    .select("id").like("storage_path", `${prefix}/%`).limit(1);
  if (claimError) throw ioError("Media references could not be checked.", claimError, claimStatus);
  if (claimed?.length) return;
  const bucket = await serviceWriteMediaStore(admin,true);
  const pending = new Set<string>(paths);
  // Also discover generated card versions/copies not referenced by post_media.
  // Finish listing before deleting, so listing cannot skip removed objects.
  const walked=new Set<string>();
  const walk = async (directory: string) => {
    if(walked.has(directory))return;walked.add(directory);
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
