// PostgREST caps one response (1000 rows by default) and truncates silently.
// Reads that can exceed that page through every row with a caller-supplied
// stable order; any page error fails the whole read rather than return part.
const PAGE = 1000;
export async function pagedRows<T>(page:(from:number,to:number)=>PromiseLike<{data:T[]|null;error:unknown}>):Promise<T[]>{
  const rows:T[]=[];
  for(let from=0;;from+=PAGE){
    const {data,error}=await page(from,from+PAGE-1);
    if(error)throw error;
    rows.push(...(data??[]));
    if((data??[]).length<PAGE)return rows;
  }
}
