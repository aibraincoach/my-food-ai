/** Only a real FDC source may carry its record pair; estimates and labels do not. */
export function recordMetadata(food:{description?:unknown;dataType?:unknown}|null,sourceRef:string|null):{record_description:string|null;record_data_type:string|null}{
 if(!food||!sourceRef||! /^[1-9]\d*$/.test(sourceRef)||typeof food.description!=='string'||typeof food.dataType!=='string')return{record_description:null,record_data_type:null};
 return{record_description:food.description,record_data_type:food.dataType};
}
