import {attributedUrl,validAttributionToken} from './attribution';
export type ShareTarget={kind:'meal'|'profile';id:string;private:boolean}|{kind:'profile';handle:string;private:false};
/** One instance per share component. Recoverable URLs never leave memory. Each
 * preparation mints afresh; only the server's60/hour refusal reuses the last. */
export function createAttributionSequence(fetcher:typeof fetch=fetch){
 const latest=new Map<string,string>();let generation=0;
 return{
  clear(){generation++;latest.clear();},
  latestUrl:(base:string)=>latest.get(base)??base,
  async prepare(base:string,target:ShareTarget,signal:AbortSignal):Promise<string>{
   const current=generation;
   try{const response=await fetcher('/api/share-attribution',{method:'POST',cache:'no-store',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(target)});
    if(current!==generation||signal.aborted)return base;
    if(response.status===429)return latest.get(base)??base;
    if(!response.ok)return base;
    const data=await response.json();if(current!==generation||signal.aborted)return base;if(!validAttributionToken(data?.token))return base;
    const url=attributedUrl(base,data.token);latest.delete(base);latest.set(base,url);if(latest.size>2)latest.delete(latest.keys().next().value!);
    return url;
   }catch{return base;}
  },
 };
}
