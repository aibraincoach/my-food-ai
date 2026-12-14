import {after} from 'next/server';
import {photoScreenIdentity,samePhotoScreen} from '@/lib/moderation/photo-screen-read';
import {abortSignals} from '@/lib/cancellation';
import {photoForAccess} from '@/lib/media/photo-access';
import {createAdminClient} from '@/lib/supabase/admin';

import {storedSharpPhoto} from '@/lib/posts/stored-photo';

// Current versioned public address (retired forms return404): /p/{photo id}_{secret}_v2_{width}.webp, width 320, 640, 1080, 1200 or 1600.
// Current Everyone visibility, deletion and the exact photo secret gate each uncached read.
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_([0-9a-f]{32})_v2_(320|640|1080|1200|1600)\.webp$/;
const closed = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'};
const fail = (status: number) => new Response(null, {status, headers: closed});

export async function GET(request: Request, context: {params: Promise<{file: string}>}) {
  try {
    const {file} = await context.params;
    const match = FILE.exec(file.toLowerCase());
    if (!match || new URL(request.url).search) return fail(404);
    const [, media, secret, width] = match;
    const signal=abortSignals.any([request.signal,abortSignals.timeout(6000)]);
    const admin = createAdminClient(signal);
    const photo=await photoForAccess(admin,{kind:'public',mediaId:media,secret});if(!photo)return fail(404);
    const output=await storedSharpPhoto(admin,photo.storage_path,Number(width),{apikey:process.env.SUPABASE_SECRET_KEY!,Authorization:`Bearer ${process.env.SUPABASE_SECRET_KEY!}`},signal,{kind:'service'},photoScreenIdentity(photo.screen),{defer:after,client:signal=>createAdminClient(signal)});
    const current=await photoForAccess(admin,{kind:'public',mediaId:media,secret});
    if(!current||current.storage_path!==photo.storage_path||!samePhotoScreen(photo.screen,current.screen))return fail(404);
    signal.throwIfAborted();
    return new Response(new Uint8Array(output), {headers: {
      'Content-Type': 'image/webp',
      'X-Robots-Tag':'noindex, nofollow',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }});
  } catch { return fail(503); }
}

export const maxDuration=30;
