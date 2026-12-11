import {createAdminClient} from '@/lib/supabase/admin';
import {userWriteMediaStore,mediaDualWriteEnabled} from '@/lib/media/store/write-server';
import {NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {
  AVATAR_VARIANTS,
  AVATAR_STORED_VARIANTS,
  avatarStoragePath,
  avatarStoragePrefix,
  encodeAvatarWebp,
  readAvatarUpload,
} from '@/lib/profile/avatar';

export const maxDuration = 300;

async function removeStoredAvatar(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  mediaId: string,
) {
  const paths = AVATAR_STORED_VARIANTS.map(variant => avatarStoragePath(userId, mediaId, variant));
  const removed=await (await userWriteMediaStore(supabase,userId)).remove(paths);
  if(removed.error&&mediaDualWriteEnabled())throw removed.error;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {data: {user}} = await supabase.auth.getUser();
  if (!user) return NextResponse.json({message_code: "route_ac6a88b19530"}, {status: 401});

  const form = await request.formData().catch(() => null);
  const file = form?.get('photo');
  if (!(file instanceof Blob) || file.size === 0) {
    return NextResponse.json({message_code: "route_e28f25da2e9a"}, {status: 400});
  }

  let source: Buffer;
  try {
    source = await readAvatarUpload(Buffer.from(await file.arrayBuffer()));
  } catch {
    return NextResponse.json({message_code: "route_c37cfb143b8e"}, {status: 400});
  }

  const mediaId = crypto.randomUUID();
  try {
    for (const variant of AVATAR_VARIANTS) {
      const body = await encodeAvatarWebp(source, variant);
      const path = avatarStoragePath(user.id, mediaId, variant);
      const {error} = await (await userWriteMediaStore(supabase,user.id)).put(path, body, {
        contentType: 'image/webp',
        upsert: !mediaDualWriteEnabled(),
      });
      if (error) throw error;
    }
  } catch {
    await removeStoredAvatar(supabase, user.id, mediaId);
    return NextResponse.json({message_code: "route_b01b8dcc9403"}, {status: 503});
  }

  if (mediaDualWriteEnabled()) {
    // The RPC commits the old keys to the cleanup queue with the replacement.
    // Storage cleanup must not turn a committed new avatar into a failed POST.
    const {error} = await createAdminClient().rpc('set_avatar_with_cleanup', {p_owner_id: user.id,p_media_id: mediaId,p_large_px:AVATAR_VARIANTS[0]});
    if (error) {
      // A lost RPC acknowledgement may follow a committed replacement. Never
      // delete its new keys on an uncertain transaction outcome.
      return NextResponse.json({message_code: "route_b01b8dcc9403"}, {status: 503});
    }
  } else {
    const {data: prior} = await supabase.from('profiles').select('avatar_media_id').eq('id', user.id).maybeSingle();
    const {error: profileError} = await supabase.from('profiles').update({avatar_media_id: mediaId,avatar_large_px:AVATAR_VARIANTS[0],avatar_size_media_id:mediaId}).eq('id', user.id);
    if (profileError) {
      await removeStoredAvatar(supabase, user.id, mediaId);
      return NextResponse.json({message_code: "route_b01b8dcc9403"}, {status: 503});
    }
    if (prior?.avatar_media_id && prior.avatar_media_id !== mediaId) {
      await removeStoredAvatar(supabase, user.id, prior.avatar_media_id);
    }
  }

  return NextResponse.json({avatar_media_id: mediaId});
}

export async function DELETE() {
  const supabase = await createClient();
  const {data: {user}} = await supabase.auth.getUser();
  if (!user) return NextResponse.json({message_code: "route_ac6a88b19530"}, {status: 401});

  if (mediaDualWriteEnabled()) {
    const {error} = await createAdminClient().rpc('set_avatar_with_cleanup', {p_owner_id: user.id,p_media_id: null});
    return error
      ? NextResponse.json({message_code: "route_0c82f1c92275"}, {status: 503})
      : NextResponse.json({ok: true});
  }

  const {data: profile} = await supabase.from('profiles').select('avatar_media_id').eq('id', user.id).maybeSingle();
  const mediaId = profile?.avatar_media_id;
  if (!mediaId) return NextResponse.json({ok: true});

  const {error} = await supabase.from('profiles').update({avatar_media_id: null}).eq('id', user.id);
  if (error) return NextResponse.json({message_code: "route_0c82f1c92275"}, {status: 503});

  await removeStoredAvatar(supabase, user.id, mediaId);
  const listed = await (await userWriteMediaStore(supabase,user.id)).list(avatarStoragePrefix(user.id, mediaId), {limit: 100});
  if(listed.error&&mediaDualWriteEnabled())throw listed.error;
  if (listed.data?.entries.length) {
    const removed=await (await userWriteMediaStore(supabase,user.id)).remove(listed.data.entries.map(row => `${avatarStoragePrefix(user.id, mediaId)}/${row.name}`));
    if(removed.error&&mediaDualWriteEnabled())throw removed.error;
  }

  return NextResponse.json({ok: true});
}
