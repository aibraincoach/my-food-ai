import {isFoodRef} from '../foods/refs';
/** Identity comes only from the record supplying the stored numbers. A blend of several records is stored as "0". */
export function recordMetadata(food:{description?:unknown;dataType?:unknown}|null,sourceRef:unknown):{record_description:string|null;record_data_type:string|null}{
 if(!food||typeof sourceRef!=='string'||!(sourceRef==='0'||isFoodRef(sourceRef))||typeof food.description!=='string'||!food.description.trim()||food.description.length>500||typeof food.dataType!=='string'||!food.dataType.trim()||food.dataType.length>80)return{record_description:null,record_data_type:null};
 return{record_description:food.description,record_data_type:food.dataType};
}
/** Camel-case boundary used by scaled food and barcode values. */
export function scaledRecordMetadata(sourceRef:unknown,description:unknown,dataType:unknown){
 const pair=recordMetadata({description,dataType},sourceRef);
 return{recordDescription:pair.record_description,recordDataType:pair.record_data_type};
}
/** Copies keep their stored pair without another lookup or reconstruction. */
export function storedRecordMetadata(row:{source_ref?:unknown;record_description?:unknown;record_data_type?:unknown}){
 return recordMetadata({description:row.record_description,dataType:row.record_data_type},row.source_ref);
}
