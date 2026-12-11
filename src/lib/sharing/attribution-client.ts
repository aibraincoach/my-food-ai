import {attributedUrl,validAttributionToken} from './attribution';
type Target={kind:'meal'|'profile';id:string;private:boolean};
/** One instance per share component. Recoverable URLs never leave memory. Each
 * preparation mints afresh; only the server's60/hour refusal reuses the last. */
export function createAttributionSequence(fetcher:typeof fetch=fetch){
 const latest=new Map<string,string>();
 return{
  latestUrl:(base:string)=>latest.get(base)??base,
  async prepare(base:string,target:Target,signal:AbortSignal):Promise<string>{
   try{const response=await fetcher('/api/share-attribution',{method:'POST',cache:'no-store',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(target)});
    if(response.status===429)return latest.get(base)??base;
    if(!response.ok)return base;
    const data=await response.json();if(!validAttributionToken(data?.token))return base;
    const url=attributedUrl(base,data.token);latest.delete(base);latest.set(base,url);if(latest.size>2)latest.delete(latest.keys().next().value!);
    return url;
   }catch{return base;}
  },
 };
}
