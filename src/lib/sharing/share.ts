import {validAttributionSearch} from './attribution';
import {APP_NAME,publicAppUrl} from '@/lib/brand';
export function mealShareTitle(caption:string,names:string[]){return caption.trim()||names.map(name=>name.trim()).filter(Boolean).join(', ')||APP_NAME;}
export function mealShareUrl(code:string){if(!/^[2-9A-HJ-NP-Za-km-z]{8}$/.test(code))throw new Error('Invalid meal');return publicAppUrl('/m/'+code);}
export function privateMealShareUrl(secret:string){if(!/^[A-Za-z0-9]{22}$/.test(secret))throw new Error('Invalid meal link');return publicAppUrl('/s/'+secret);}

export function canShareMeal(url: string, platform: Partial<Pick<Navigator, 'share' | 'canShare'>>): boolean {
  try {
    return typeof platform.share === 'function' && platform.canShare?.({url}) === true;
  } catch {
    return false;
  }
}

export function nativeMealShare(url: string, title: string, platform: Pick<Navigator, 'share'>) {
  return launchShare({title, url}, platform);
}

async function launchShare(data: ShareData, platform: Pick<Navigator, 'share'>) {
  try {
    await platform.share(data);
    return 'shared' as const;
  } catch (error) {
    if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') {
      return 'cancelled' as const;
    }
    throw error;
  }
}

export type PrivateShareTarget = 'messages' | 'whatsapp' | 'copy' | 'line';

export function privateShareTargets(locale: string): PrivateShareTarget[] {
  return locale === 'ja' ? ['line', 'messages', 'whatsapp', 'copy'] : ['messages', 'whatsapp', 'copy', 'line'];
}

export function privateShareTargetUrl(target: Exclude<PrivateShareTarget, 'copy'>, url: string, title: string, ios = false) {
  const parsed = new URL(url);
  if (parsed.origin !== new URL(publicAppUrl('/')).origin || !validAttributionSearch(parsed) ||
    parsed.hash || !/^\/s\/[A-Za-z0-9]{22}$/.test(parsed.pathname)) {
    throw Error('Invalid private share address');
  }
  const text = title.replaceAll(url, '').trim();
  const message = [text, url].filter(Boolean).join('\n');
  if (target === 'messages') return 'sms:' + (ios ? '&' : '?') + 'body=' + encodeURIComponent(message);
  if (target === 'whatsapp') return 'https://wa.me/?' + new URLSearchParams({text: message});
  if (target === 'line') return 'https://social-plugins.line.me/lineit/share?' + new URLSearchParams({url, text});
  throw Error('Invalid private share target');
}

export async function nativePrivateMealShare(url: string, title: string, file: File | null, platform: Pick<Navigator, 'share' | 'canShare' | 'clipboard'>) {
  if (typeof platform.share !== 'function') {
    await platform.clipboard.writeText(url);
    return 'copied' as const;
  }
  let files: File[] | undefined;
  try {
    if (file && platform.canShare?.({files: [file]})) files = [file];
  } catch {
    // A browser that refuses files can still open its link share sheet.
  }
  return launchShare({title, url, ...(files ? {files} : {})}, platform);
}

export async function copyPrivateLinkAndOpenMessages(
  url: string, title: string, ios: boolean, clipboard: Pick<Clipboard, 'writeText'>, open: (address: string) => void
) {
  const address = privateShareTargetUrl('messages', url, title, ios);
  const copied = (async () => clipboard.writeText(url))();
  let openError: unknown;
  try {
    open(address);
  } catch (error) {
    openError = error;
  }
  await copied;
  if (openError) throw openError;
  return 'copied' as const;
}
