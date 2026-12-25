'use client';
import {useTranslations} from 'next-intl';
import {useSyncExternalStore} from 'react';
import {uploadManager} from '@/lib/posts/upload-manager';
import {Sheet} from './ui/Sheet';

/** A photo whose owner couldn't be proven was dropped: say so at once, wherever the person is, until they answer. */
export default function UnownedPhotoNotice(){
 const t=useTranslations('feed');
 const open=useSyncExternalStore(uploadManager.subscribe,uploadManager.unowned,()=>false);
 return <Sheet confirmation open={open} onClose={uploadManager.acknowledgeUnowned} label={t('unownedPhoto')}>
  <p>{t('unownedPhoto')}</p>
  <button type="button" className="min-h-tap text-accent" onClick={uploadManager.acknowledgeUnowned}>{t('acknowledgeLost')}</button>
 </Sheet>;
}
