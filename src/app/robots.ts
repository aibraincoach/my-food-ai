import type {MetadataRoute} from 'next';
import {publicAppUrl} from '@/lib/brand';
export default function robots(): MetadataRoute.Robots {
  return {rules: {userAgent: '*', allow: ['/s/', '/m/', '/social/', '/p/', '/a/', '/welcome', '/sign-in', '/sign-up', '/icons/', '/_next/static/'], disallow: ['/', '/api/', '/posts/', '/people/', '/profile/', '/admin/']}, sitemap: publicAppUrl('/sitemap.xml')};
}
