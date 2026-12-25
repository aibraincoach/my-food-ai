// Stands in for our own food tables: the same rows PostgREST returns, made from the USDA-shaped foods the tests hold.
const TABLE={Foundation:'usda-foundation','Survey (FNDDS)':'usda-fndds','SR Legacy':'usda-sr'};
export const localRow=food=>({food_table:TABLE[food.dataType],record:String(food.fdcId),release:'test',name:food.description,other_names:food.additionalDescriptions??null,food_group:food.foodCategory??null,
 nutrients:Object.fromEntries((food.foodNutrients??[]).filter(n=>typeof n.value==='number').map(n=>[n.nutrientId,n.value])),marks:{},portions:food.foodPortions??[]});
export const answer=data=>{const request={abortSignal(){return request;},then(resolve,reject){return Promise.resolve({data,error:null,status:200}).then(resolve,reject);}};return request;};
/** `foods` is a list, or a function of the search words. Packaged foods live only at USDA, so they are left out. */
export const localSearch=(foods,seen)=>(name,args)=>{
 if(name!=='search_reference_foods')throw Error('Unexpected database function '+name);
 seen?.push(args.p_query);
 return answer((typeof foods==='function'?foods(args.p_query):foods).filter(food=>food.dataType in TABLE).map(localRow));
};
/** Adds the search to a fixture database that has none; its other functions keep working. */
export const withLocalFoods=(db,foods,seen)=>{const other=db.rpc?.bind(db),search=localSearch(foods,seen);return Object.assign(db,{rpc:(name,args)=>name==='search_reference_foods'||!other?search(name,args):other(name,args)});};
/** A fixture database whose own tables don't hold the record a test reads by number, so the read goes on to USDA. */
export const notInTables=db=>{const from=db.from.bind(db),none={select:()=>none,in:()=>none,eq:()=>none,limit:()=>answer([])};return Object.assign(db,{from:table=>table==='all_reference_foods'?none:from(table)});};
