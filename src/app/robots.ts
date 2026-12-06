import type {MetadataRoute} from 'next';
import {publicAppUrl} from '@/lib/brand';
export default function robots(): MetadataRoute.Robots {
  return {rules: {userAgent: '*', allow: ['/welcome', '/sign-in', '/sign-up'], disallow: ['/', '/api/', '/posts/', '/people/', '/social/', '/profile/', '/admin/']}, sitemap: publicAppUrl('/sitemap.xml')};
}
