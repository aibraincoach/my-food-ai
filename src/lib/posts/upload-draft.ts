import {photoUploadDirectory} from '@/lib/media/paths';
import {publishAuthoredPost} from './author-locale';
import type {Locale} from '@/i18n/locales';
import {CaptureFailureError} from '@/lib/posts/capture-failure';
import type {ApiMessageCode} from '@/i18n/api-codes';
import type { SupabaseClient } from "@supabase/supabase-js";
import { signShotUploads, type SignedUpload } from "@/lib/media/storage";
import type {VenueInput} from '@/lib/venues/validation';
import type {MealVenueLinkState} from '@/lib/venues/attach';

export interface UploadShot { position: number; width: number; height: number; phash?: string }
export function validUploadShots(value: unknown): value is UploadShot[] {
  return Array.isArray(value) && value.length <= 8 && value.every((shot, index) => {
    if (!shot || typeof shot !== "object" || shot.position !== index || !Number.isInteger(shot.width) || shot.width < 1 || shot.width > 4096 || !Number.isInteger(shot.height) || shot.height < 1 || shot.height > 4096) return false;
    if (shot.phash === undefined) return true;
    if (typeof shot.phash !== "string" || !/^-?\d{1,20}$/.test(shot.phash)) return false;
    const hash = BigInt(shot.phash);
    return hash >= -(BigInt(1) << BigInt(63)) && hash < (BigInt(1) << BigInt(63));
  });
}
/** #1486: the browser uploads a draft's photos straight to Supabase. Before
 * the meal becomes visible, its originals and .feed.jpg previews are copied
 * create-only and byte-verified to R2, so R2-only reads serve it from the first
 * render. A failed copy fails the publish (the draft is kept for a retry); a
 * retry where R2 already holds the same bytes reconciles. No fallback. */
type MirrorCopy = (db: SupabaseClient, path: string, read: {maxBytes: number; signal: AbortSignal; required?: boolean}) => Promise<void>;
export async function mirrorDraftPhotos(db: SupabaseClient, userId: string, postId: string,
  deps?: {dualWrite: () => boolean; copy: MirrorCopy}): Promise<string[]> {
  let dualWrite: () => boolean, copy: MirrorCopy;
  if (deps) ({dualWrite, copy} = deps);
  else { const writer = await import('@/lib/media/store/write-server'); dualWrite = writer.mediaDualWriteEnabled; copy = writer.mirrorPrimaryCopy; }
  if (!dualWrite()) return [];
  const copied:string[]=[];
  const {data:draft,error:draftError}=await db.from('post_upload_drafts').select('shots,published,upload_generation').eq('id',postId).eq('user_id',userId).maybeSingle();
  if(draftError||!draft)throw new Error('Draft photos could not be read.');
  let paths:string[];
  if(draft.published){
    const {data,error}=await db.from('post_media').select('storage_path').eq('post_id',postId).eq('kind','photo').order('position');
    if(error||!data)throw new Error('Published photos could not be read.');
    paths=data.map((row:{storage_path:string})=>row.storage_path);
  }else{
    if(!validUploadShots(draft.shots))throw new Error('Draft photo metadata is invalid.');
    const directory=photoUploadDirectory(userId,postId,draft.upload_generation)+'/';
    paths=draft.shots.map((shot:UploadShot)=>directory+shot.position+'.jpg');
  }
  const [{isOwnedPhotoPath}, {feedPhotoPath, MAX_FEED_SOURCE_BYTES}, {MAX_ORIGINAL_PHOTO_BYTES, mediaTransferDeadlineMs}, {abortSignals}] = await Promise.all([
    import('@/lib/media/paths'), import('@/lib/posts/feed-photo'), import('@/lib/media/photo-limits'), import('@/lib/cancellation')]);
  for (const path of paths) {
    if (!isOwnedPhotoPath(path, userId, postId)) throw new Error('Draft photo path does not belong to this meal.');
    await copy(db, path, {maxBytes: MAX_ORIGINAL_PHOTO_BYTES, signal: abortSignals.timeout(mediaTransferDeadlineMs(MAX_ORIGINAL_PHOTO_BYTES)), required: true});
    const feed = feedPhotoPath(path, userId, postId);
    if (feed) await copy(db, feed, {maxBytes: MAX_FEED_SOURCE_BYTES, signal: abortSignals.timeout(mediaTransferDeadlineMs(MAX_FEED_SOURCE_BYTES))});
    copied.push(path,...(feed?[feed]:[]));
  }
  return copied;
}

export type PublishUploadDeps = {
  attachDraftVenue?: (admin: SupabaseClient, userId: string, postId: string, venue: VenueInput) => Promise<boolean>;
  mealVenueLinkState?: (db: SupabaseClient, userId: string, postId: string) => Promise<MealVenueLinkState>;
};

export async function publishUpload(db: SupabaseClient, userId: string, operationId: string,authorLocale:Locale, mirror: (db:SupabaseClient,userId:string,operationId:string)=>Promise<string[]|void> = mirrorDraftPhotos, deps?: PublishUploadDeps) {
  const copied=await mirror(db, userId, operationId);
  const { data: draftRow, error: draftError } = await db.from('post_upload_drafts').select('published,venue').eq('id',operationId).eq('user_id',userId).maybeSingle();
  if (draftError) {
    const failure = new Error("The photo upload could not be completed. Your draft was kept; try again.");
    failure.cause = draftError;
    throw failure;
  }
  const venueSnapshot = draftRow?.published ? null : draftRow?.venue ?? null;
  const { data, error } = await publishAuthoredPost(db,'upload_publish',{p_operation_id:operationId,p_user_id:userId},authorLocale);
  if (error || typeof data !== "string") {
    const failure = new Error("The photo upload could not be completed. Your draft was kept; try again.");
    if (/expired/i.test(error?.message ?? "")) failure.name = "UploadExpiredError";
    throw failure;
  }
  if(copied?.length)await (await import('@/lib/media/store/write-server')).retirePrimaryCopies(db,copied);
  if(venueSnapshot&&!draftRow?.published){
    try {
      const { data: afterRow, error: afterError } = await db.from('post_upload_drafts').select('published,venue').eq('id',operationId).eq('user_id',userId).maybeSingle();
      if (afterError) {
        console.error('Draft row could not be re-read after publish; attaching venue from snapshot.',{operationId,cause:afterError});
      } else if (!afterRow?.published) {
        return data;
      }
      const linkState = deps?.mealVenueLinkState
        ?? (async (admin, owner, postId) => (await import('@/lib/venues/attach')).mealVenueLinkState(admin, owner, postId));
      const linked = await linkState(db, userId, data);
      if (linked === 'linked') return data;
      if (linked === 'unknown') {
        console.error('Draft venue attach skipped: meal venue link could not be verified.',{operationId});
        return data;
      }
      const {validVenueInput}=await import('@/lib/venues/validation');
      if (!validVenueInput(venueSnapshot)) return data;
      const attach = deps?.attachDraftVenue ?? (async (admin, owner, postId, venue) =>
        (await import('@/lib/venues/attach')).attachVenueToMeal(admin, owner, postId, venue));
      if (!await attach(db, userId, data, venueSnapshot)) console.error('Draft venue could not be attached.',{operationId,venueId:venueSnapshot.id});
    } catch (cause) {
      console.error('Draft venue attach failed after publish; meal is already published.',{operationId,cause});
    }
  }
  return data;
}

export interface ReservationInput {
  operationId: string;
  caption: string;
  eatenAt: string;
  shots: UploadShot[];
  location: unknown;
  notEatenPositions: number[];
  saveAsMeal: boolean;
  showOnMap?: boolean;
  renderZone: string | null;
  audience?: import("@/lib/social/visibility").MealVisibility | null;
}

export class UploadReservationError extends CaptureFailureError {
  constructor(public readonly status: 409 | 410 | 503, messageCode: ApiMessageCode) {
    super({code:messageCode});
    this.name = "UploadReservationError";
  }
}

/** The service decides the path generation for every reserved draft.
 * The owner comes from auth.getUser(), never from a JSON body or operation ID.
 * No URL is signed when the RPC refuses an arbitrary/other-owner operation or
 * reports an already published tombstone. Existing URLs still expire normally.
 */
export async function reserveUpload(admin: SupabaseClient, ownerDb: SupabaseClient, userId: string, input: ReservationInput,authorLocale:Locale): Promise<{ postId: string; published: boolean; uploads: SignedUpload[] }> {
  const options = {
    p_operation_id: input.operationId, p_user_id: userId,
    p_caption: input.caption, p_eaten_at: input.eatenAt,
    p_shots: input.shots, p_location: input.location, p_versioned_upload: true,
    p_save_as_meal: input.saveAsMeal, p_render_zone: input.renderZone,
  };
  const { data, error } = await publishAuthoredPost(admin,'upload_reserve',{...options,p_not_eaten_positions:input.notEatenPositions,p_audience:input.audience??null,p_show_on_map:input.showOnMap??false},authorLocale);
  if (error || !data || data.id !== input.operationId || typeof data.published !== "boolean") {
    const expired = /expired/i.test(error?.message ?? "");
    throw new UploadReservationError(expired ? 410 : 409, expired ? "uploadExpired" : "route_efbf3451e49b");
  }
  if (data.published || !input.shots.length) return { postId: input.operationId, published: data.published, uploads: [] };
  const generation = data.upload_generation == null ? undefined : data.upload_generation;
  if (generation !== undefined && (typeof generation !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(generation))) {
    throw new UploadReservationError(503, 'route_c20d53c5075e');
  }
  try {
    const uploads = await signShotUploads(ownerDb, userId, input.operationId, input.shots.map(shot => shot.position), { upsert: generation === undefined, generation });
    return { postId: input.operationId, published: false, uploads };
  } catch {
    throw new UploadReservationError(503, "route_c20d53c5075e");
  }
}
