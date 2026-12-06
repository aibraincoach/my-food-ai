import {APP_NAME} from '@/lib/brand';
export const dynamic = 'force-static';
export function GET() {
  return Response.json({
  "name": APP_NAME,
  "short_name": APP_NAME,
  "start_url": "/",
  "display": "standalone",
  "background_color": "#FAFAF9",
  "theme_color": "#FAFAF9",
  "icons": [
    {
      "src": "/icons/icon-192.png",
      "sizes": "192x192",
      "type": "image/png",
      "purpose": "any"
    },
    {
      "src": "/icons/icon-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "any"
    }
  ]
}, {headers: {'Content-Type': 'application/manifest+json'}});
}
