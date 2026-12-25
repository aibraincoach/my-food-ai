// Client-side normalization drops EXIF/GPS and bakes orientation into the pixels.
import {MAX_ORIGINAL_PHOTO_BYTES,ORIGINAL_PHOTO_LONG_SIDE} from './photo-limits';
import {CaptureFailureError} from '@/lib/posts/capture-failure';

export interface ReencodedShot {original:Blob;feed:Blob;phash:string;width:number;height:number}
const FEED_LONG_SIDE=1920;
class EncodingFailure extends Error {constructor(readonly kind:'decode'|'canvas'|'export'){super(kind);}}
function release(canvas:HTMLCanvasElement){canvas.width=0;canvas.height=0;}
function drawScaled(img:HTMLImageElement,longSide:number):HTMLCanvasElement{
 const scale=Math.min(1,longSide/Math.max(img.naturalWidth,img.naturalHeight));
 const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
 try{const ctx=canvas.getContext('2d');if(!ctx)throw new EncodingFailure('canvas');ctx.drawImage(img,0,0,canvas.width,canvas.height);return canvas;}catch(error){release(canvas);throw error;}
}
function toJpeg(canvas:HTMLCanvasElement):Promise<Blob>{return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new EncodingFailure('export')),'image/jpeg',0.85));}
function differenceHash(source:HTMLCanvasElement):string{
 const canvas=document.createElement('canvas');canvas.width=9;canvas.height=8;
 try{const ctx=canvas.getContext('2d');if(!ctx)throw new EncodingFailure('canvas');ctx.drawImage(source,0,0,9,8);const pixels=ctx.getImageData(0,0,9,8).data;const gray=(i:number)=>pixels[i]*.299+pixels[i+1]*.587+pixels[i+2]*.114;let hash=BigInt(0);for(let y=0;y<8;y++)for(let x=0;x<8;x++)hash=(hash<<BigInt(1))|BigInt(gray((y*9+x)*4)>gray((y*9+x+1)*4)?1:0);return BigInt.asIntN(64,hash).toString();}finally{release(canvas);}
}
async function scaledJpeg(img:HTMLImageElement,longSide:number,withHash=false){
 for(let attempt=0;;attempt++){
  let canvas:HTMLCanvasElement|undefined;
  try{canvas=drawScaled(img,longSide);const blob=await toJpeg(canvas);
   // Storage refuses anything larger, so say it before the upload starts.
   if(blob.size>MAX_ORIGINAL_PHOTO_BYTES)throw new EncodingFailure('export');
   return{blob,width:canvas.width,height:canvas.height,phash:withHash?differenceHash(canvas):''};}
  catch(error){if(!(error instanceof EncodingFailure)||error.kind==='decode'||attempt===1)throw error;}
  finally{if(canvas)release(canvas);}
 }
}
async function withImage<T>(file:File,run:(img:HTMLImageElement)=>Promise<T>):Promise<T>{
 const url=URL.createObjectURL(file),img=new Image();
 try{
  await new Promise<void>((resolve,reject)=>{img.onload=()=>resolve();img.onerror=()=>reject(new EncodingFailure('decode'));img.src=url;});
  return await run(img);
 }catch(error){
  if(error instanceof DOMException&&error.name==='NotReadableError')throw error;
  const code=error instanceof EncodingFailure?error.kind==='decode'?'photoDecodeFailed':error.kind==='export'?'photoExportFailed':'photoCanvasFailed':'photoPreparationFailed';
  throw new CaptureFailureError({code,values:{name:file.name||'photo'}});
 }finally{img.onload=null;img.onerror=null;img.src='';URL.revokeObjectURL(url);}
}
export async function reencodeShot(file:File):Promise<ReencodedShot>{
 return withImage(file,async img=>{
  const original=await scaledJpeg(img,ORIGINAL_PHOTO_LONG_SIDE,true);
  // Original pixels have been released before allocating the feed surface.
  const feed=Math.max(img.naturalWidth,img.naturalHeight)<=FEED_LONG_SIDE?original.blob:(await scaledJpeg(img,FEED_LONG_SIDE)).blob;
  return{original:original.blob,feed,phash:original.phash,width:original.width,height:original.height};
 });
}
/** One normalized original, without allocating unused feed or hash surfaces. */
export async function reencodeOriginal(file:File,longSide=ORIGINAL_PHOTO_LONG_SIDE):Promise<Blob>{
 if(!Number.isInteger(longSide)||longSide<1||longSide>ORIGINAL_PHOTO_LONG_SIDE)throw new Error('Invalid photo dimensions.');
 return withImage(file,async img=>(await scaledJpeg(img,longSide)).blob);
}
export function storagePaths(userId:string,postId:string,position:number){return{original:`${userId}/${postId}/${position}.jpg`,feed:`${userId}/${postId}/${position}.feed.jpg`};}
