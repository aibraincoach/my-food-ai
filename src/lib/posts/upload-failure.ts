import {createClient} from '@/lib/supabase/client';
import {isPhotoPreparationFailure} from './capture-failure';

type PhotoPreparationKind = 'new-meal' | 'label' | 'profile-photo';
export type UploadFailure = {
  status: string | null;
  detail: string | null;
  bytes: number | null;
  mime: string | null;
  user_agent: string | null;
} & (
  {post_id: string; kind: 'attachment'; stage: 'encode' | 'sign' | 'put-original' | 'put-feed' | 'attach'} |
  {post_id: null; kind: PhotoPreparationKind; stage: 'encode'}
);

export async function reportUploadFailure(row: UploadFailure): Promise<void> {
  try {
    const db = createClient();
    const owner = (await db.auth.getSession()).data.session?.user.id;
    if (owner) await db.from('upload_failures').insert({...row, user_id: owner});
  } catch { /* A failure report never changes what the person sees. */ }
}

export async function prepareReportedPhoto<T>(kind: PhotoPreparationKind, file: File, prepare: () => Promise<T>): Promise<T> {
  try {
    return await prepare();
  } catch (error) {
    const code = isPhotoPreparationFailure(error) ? error.failure.code : 'photoPreparationFailed';
    void reportUploadFailure({
      post_id: null, kind, stage: 'encode', status: null, detail: code,
      bytes: file.size, mime: file.type.slice(0, 80) || null, user_agent: null,
    });
    throw error;
  }
}
