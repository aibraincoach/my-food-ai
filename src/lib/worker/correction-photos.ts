import {MEAL_ATTACHMENT_PHOTO_LIMIT} from '@/lib/posts/attachment-limit';

// "photo 20", "Photo #20", "the 20th photo", "20枚目", "写真20". Numbers count the
// carousel as the person sees it (every photo, from 1), not only food photos.
const PATTERNS=[/\bphoto\s*#?\s*(\d{1,3})\b/gi,/\b(\d{1,3})(?:st|nd|rd|th)\s+photo\b/gi,/(?<!\d)(\d{1,3})\s*枚目/g,/写真\s*(\d{1,3})(?!\d)/g];
export function namedPhotoNumbers(texts:readonly string[]):number[]{
 const found:{at:number;value:number}[]=[];
 texts.forEach((text,index)=>{for(const pattern of PATTERNS)for(const match of text.matchAll(pattern))found.push({at:index*1e6+(match.index??0),value:Number(match[1])});});
 return [...new Set(found.sort((a,b)=>a.at-b.at).map(entry=>entry.value).filter(value=>value>=1&&value<=MEAL_ATTACHMENT_PHOTO_LIMIT))];
}
/** The bound stays; this chooses which photos fill it. Photos the correction
 * names by number go first, then the rest in meal order. */
export function chooseCorrectionPhotos<T extends {position:number;eligible:boolean}>(photos:readonly T[],texts:readonly string[],limit:number):T[]{
 const ordered=[...photos].sort((a,b)=>a.position-b.position);
 const named=namedPhotoNumbers(texts).map(number=>ordered[number-1]).filter((photo):photo is T=>Boolean(photo?.eligible));
 const rest=ordered.filter(photo=>photo.eligible&&!named.includes(photo));
 return [...named,...rest].slice(0,limit);
}
