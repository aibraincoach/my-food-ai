// The drawn editor accepts 50 Unicode code points; storage/search retain their
// existing 80-character contract so older names remain readable and searchable.
export const PROFILE_NAME_EDIT_LIMIT=50;
export function editedProfileName(current:string,next:string):string{
 if([...current].length>PROFILE_NAME_EDIT_LIMIT)return [...next].length<[...current].length?next:current;
 return [...next].slice(0,PROFILE_NAME_EDIT_LIMIT).join('');
}
