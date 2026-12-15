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

export async function nativeMealShare(url: string, title: string, platform: Pick<Navigator, 'share'>) {
  try {
    await platform.share({title, url});
    return 'shared' as const;
  } catch (error) {
    if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') {
      return 'cancelled' as const;
    }
    throw error;
  }
}
