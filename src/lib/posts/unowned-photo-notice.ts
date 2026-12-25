const KEY='mfa-unowned-photo';
let waiting=false;
/** Says once that a photo was dropped because its owner couldn't be proven. Stored so that a reload doesn't lose it. */
export const unownedPhotoNotice={
 waiting:()=>{if(waiting)return true;try{return localStorage.getItem(KEY)==='1';}catch{return false;}},
 set:()=>{waiting=true;try{localStorage.setItem(KEY,'1');}catch{/* Private browsing: this page still shows it. */}},
 clear:()=>{waiting=false;try{localStorage.removeItem(KEY);}catch{/* Nothing was stored. */}},
};
