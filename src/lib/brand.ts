import brand from './brand.json';

export const APP_NAME = brand.name;
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || brand.siteUrl;
const site = new URL(SITE_URL);
if (site.origin !== SITE_URL || site.username || site.password ||
    !(site.protocol === 'https:' || site.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname))) {
  throw new Error('NEXT_PUBLIC_SITE_URL must be a complete HTTPS origin or loopback origin');
}
export function publicAppUrl(path: string) {
  if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Expected an app path');
  const url = new URL(path, SITE_URL);
  if (url.origin !== SITE_URL) throw new Error('Unexpected public-link origin');
  return url.href;
}
export function brandMessages<T>(messages: T): T {
  if (typeof messages === 'string') return messages.replaceAll('__APP_NAME__', APP_NAME) as T;
  if (messages && typeof messages === 'object') return Object.fromEntries(
    Object.entries(messages).map(([key, value]) => [key, brandMessages(value)])
  ) as T;
  return messages;
}
