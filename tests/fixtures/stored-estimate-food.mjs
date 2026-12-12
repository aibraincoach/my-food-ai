// Historical reference fixture only. No producer, model schema, parsing or validation.
// These recorded nutrient values exercise surviving estimate readers/replay.
export function storedEstimateFixture(row){
 const definitions=[[1008,'Energy','KCAL','calories'],[1003,'Protein','G','protein_g'],[1005,'Carbohydrate, by difference','G','carbs_g'],[1004,'Total lipid (fat)','G','fat_g'],[1079,'Fiber, total dietary','G','fibre_g'],[2000,'Sugars, total including NLEA','G','sugar_g'],[1093,'Sodium, Na','MG','sodium_mg'],[1057,'Caffeine','MG','caffeine_mg']];
 const category={coffee:'coffee',tea:'tea','other drink':'beverages'}[row.drink];
 return{fdcId:0,description:'Model estimate: '+row.basis,dataType:'Estimate',...(category?{foodCategory:category}:{}),approximation:{kind:'estimate',basis:row.basis},foodNutrients:definitions.filter(([id,,,key])=>row[key]!==null&&row[key]!==undefined&&(id!==1057||row[key]!==0||row.drink!=='not a drink')).map(([nutrientId,nutrientName,unitName,key])=>({nutrientId,nutrientName,unitName,value:row[key]}))};
}
