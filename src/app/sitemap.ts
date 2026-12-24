import type {MetadataRoute} from 'next';
import {publicAppUrl} from '@/lib/brand';
export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/how-it-works', '/privacy', '/terms', '/about', '/contact', '/welcome', '/sign-in', '/sign-up'].map(path => ({url: publicAppUrl(path)}));
}
