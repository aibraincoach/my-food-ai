/** Deployment modes are shared by serving, writers and health. */
export function validateMediaModes(read:string|undefined,write:string|undefined) {
 const readMode=read??'supabase',writeMode=write??'supabase';
 if(!['supabase','r2'].includes(readMode))throw Error('Invalid media read mode');
 if(!['supabase','dual','r2-only'].includes(writeMode))throw Error('Invalid media write mode');
 if(readMode==='r2'&&writeMode==='supabase')throw Error('R2 media read mode requires dual or r2-only media writes');
 if(writeMode==='r2-only'&&readMode!=='r2')throw Error('R2-only media writes require R2 reads');
 return {readMode,writeMode};
}
export function mediaReadsUseR2():boolean {
 return validateMediaModes(process.env.MEDIA_READ_MODE,process.env.MEDIA_WRITE_MODE).readMode==='r2';
}
