const KEY='mfa-unowned-photo';
// Only for a browser that stores nothing: elsewhere the stored note is the one answer, for every tab.
let unstored='';
/** Says that a photo was dropped because its owner couldn't be proven. Told to the person who was signed in then and to
 * nobody after them. Stored so that a reload doesn't lose it. */
export const unownedPhotoNotice={
 waiting:(owner:string)=>{if(!owner)return false;try{return localStorage.getItem(KEY)===owner;}catch{return unstored===owner;}},
 set:(owner:string)=>{try{localStorage.setItem(KEY,owner);}catch{unstored=owner;}},
 clear:()=>{unstored='';try{localStorage.removeItem(KEY);}catch{/* Nothing was stored. */}},
 /** Another tab showed or answered it. */
 subscribe:(changed:()=>void)=>{const heard=(event:StorageEvent)=>{if(event.key===KEY||event.key===null)changed();};window.addEventListener('storage',heard);return()=>window.removeEventListener('storage',heard);},
};
