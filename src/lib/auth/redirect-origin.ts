import {SITE_URL} from '@/lib/brand';

// PKCE verifier cookies stay on the host that started the flow.
export function authRedirectOrigin(origin: string | null): string | null {
  const allowed = new Set([SITE_URL, 'https://noexcusesfoodapp.tech', 'https://my-food-ai-ten.vercel.app']);
  if (process.env.NODE_ENV !== 'production' || process.env.VERCEL_ENV === 'preview') {
    for (const configured of [process.env.APP_URL, process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined]) {
      if (!configured) continue;
      try {
        const url = new URL(configured);
        if (url.origin === configured && !url.username && !url.password &&
            (url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) allowed.add(configured);
      } catch {}
    }
  }
  return origin !== null && allowed.has(origin) ? origin : null;
}
