const KEY='mfa-unowned-photo';
// Only for a browser that stores nothing: elsewhere the stored note is the one answer, for every tab.
let unstored=false;
/** Says that a photo was dropped because its owner couldn't be proven. Stored so that a reload doesn't lose it. */
export const unownedPhotoNotice={
 waiting:()=>{try{return localStorage.getItem(KEY)==='1';}catch{return unstored;}},
 set:()=>{try{localStorage.setItem(KEY,'1');}catch{unstored=true;}},
 clear:()=>{unstored=false;try{localStorage.removeItem(KEY);}catch{/* Nothing was stored. */}},
};
