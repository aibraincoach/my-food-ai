// Bound bytes while streaming, before JSON parsing/allocation. Never accepts a
// caller-supplied snapshot, and refuses malformed UTF-8 rather than replacing it.
export async function readReportBody(request:Request):Promise<unknown>{
 if(!request.body)throw new SyntaxError('Missing report');
 const reader=request.body.getReader();const chunks:Uint8Array[]=[];let size=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
   if(size>4096){await reader.cancel();throw new RangeError('Report body bound');}chunks.push(value);
  }
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
