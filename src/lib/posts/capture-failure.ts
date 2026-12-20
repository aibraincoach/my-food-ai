import type messages from '../../../messages/en.json';
import {API_MESSAGE_CODES,FAILURE_MESSAGE_NAMESPACES} from '@/i18n/api-codes';
export type CaptureMessageCode = keyof typeof messages.capture | keyof typeof messages.api;
export type CaptureFailure = {code:CaptureMessageCode;values?:Record<string,string|number>};
// No dictionary or locale is loaded by the upload manager.
export const CAPTURE_FAILURE_CODES = [
  "publicAudienceNoticeUnavailable",
  "photoPreparationFailed",
  "photoDecodeFailed",
  "photoExportFailed",
  "photoCanvasFailed",
  "unknownFailure",
  "route_b57f3ec3ba46",
  "route_90f611283783",
  "route_68e3d124f8a5",
  "route_07c3267907ee",
  "route_35d40f66fffa",
  "error_0795a0b4a0a6",
  "route_55f1bddd8582",
  "route_24ead72d486b",
  "route_f9138625bc22",
  "route_1841fc578710",
  "route_e1c684489cf3",
  "route_7b5714a8578a",
  "uploadExpired",
  "route_26d8c2e230c5",
  "route_10c2e5d8b96a",
  "route_73da0d100358",
  "route_9837648cf759",
  "transcriptionFailed",
  "route_ac137d59993d",
  "route_e3e80626edf3",
  "route_e4b3b1ea79cb",
  "photoStorageFailed",
  "retakeAttachment",
  "photoNotKept",
  "attachmentUploadFailed",
  "removalStorageFailed",
  "copyStorageFailed",
  "attachmentFailed",
  "selectionServerFailed",
  "drinkSaveFailed",
  "copySaveFailed",
  "copyRemovalFailed",
  "foodRemovalFailed",
  "serverFailed",
  "route_ac6a88b19530",
  "route_277df75eda6a",
  "route_f4094c5e9670",
  "route_97d26acf361a",
  "route_4a0a2e1567cf",
  "route_fbbb6b3433e9",
  "route_22819daf8128",
  "route_f6ebe8b9d706",
  "route_d5d777dc2a65",
  "route_b7ca1f666882",
  "route_bb967e31cbfd",
  "route_836c626dd8b0",
  "route_7e7874d9008c",
  "route_47befe454974",
  "route_7302ac89b495",
  "route_1502498aacbf",
  "route_b4e630f7aeff",
  "route_4683d1a2d3e1",
  "route_7015e9b9acc8",
  "route_3dbac83a74f4",
  "route_58e8c760062c",
  "route_d8890d6f2376",
  "route_c119c11ebaae",
  "route_5ac2b1cd154e",
  "route_bb3ca709a35b",
  "route_28585ec931c3",
  "route_2b5c661add89",
  "route_eb53cdb7f215",
  "route_8a9239da8a05",
  "route_fc3f44ef874c",
  "route_f24bd2262b30",
  "route_f97ebd5857bc",
  "route_ea88574adf4a",
  "route_3dafcce53b7d",
  "route_9c5ac1fe3dd7",
  "route_b91d61a2bc90",
  "route_feddb7c47125",
  "route_ddbbbee9f719",
  "route_0c82f1c92275",
  "route_fff732b010cc",
  "route_6798c08ac231",
  "route_8b0cad93568a",
  "route_6b5f780f8b11",
  "route_22cedede8c18",
  "route_e8bc94eebcee",
  "route_75dd7b606424",
  "route_f8731e88d19d",
  "route_0786ac0ef4c6",
  "route_cd303598164e",
  "route_c9652e91a22b",
  "route_0ac89faa64bf",
  "route_7f1e06ef7708",
  "route_315d69d0b774",
  "route_c7b8c7685896",
  "route_e431cb5e4a79",
  "route_56080fee81fd",
  "route_16b7bffc583d",
  "route_1108dcdbb205",
  "route_5fa4e89696f8",
  "route_d87a336a467a",
  "route_6b841a0aabbe",
  "route_ffe96d63b81f",
  "route_539a7f77b41d",
  "route_a3e13a2f5f70",
  "route_746975d64da6",
  "route_1537a97602c2",
  "route_6572182f4064",
  "route_d9093df4e1e4",
  "route_542d3857d5da",
  "route_80f004ed235a",
  "route_b37446ca6131",
  "route_6ea6a8e444f7",
  "route_860477fccdfe",
  "route_d90b8fccbd47",
  "route_39fa8eb0ad3c",
  "route_860d3b3155ad",
  "route_62ba019bd09f",
  "route_df3e655d054f",
  "route_8752bd7a7233",
  "route_7f9243203d21"
] as const;
const known = new Set<string>([...CAPTURE_FAILURE_CODES,...API_MESSAGE_CODES]);
export function failureFromResponse(body:unknown,missingCode:CaptureMessageCode='unknownFailure'):CaptureFailure {
 const code=body&&typeof body==='object'?(body as {message_code?:unknown}).message_code:undefined;
 if(code===undefined){if(!known.has(missingCode))throw new Error('Unknown route message code');return {code:missingCode};}
 if(typeof code!=='string'||!known.has(code))return {code:'unknownFailure'};
 const values=(body as {values?:unknown}).values;
 if(values===undefined)return {code:code as CaptureMessageCode};
 if(!values||typeof values!=='object'||Array.isArray(values)||Object.values(values).some(value=>typeof value!=='string'&&(typeof value!=='number'||!Number.isFinite(value))))throw new Error('Invalid route message values');
 return {code:code as CaptureMessageCode,values:values as Record<string,string|number>};
}
export class CaptureFailureError extends Error {
 constructor(readonly failure:CaptureFailure,options?:ErrorOptions){super(failure.code,options);this.name='CaptureFailureError';}
}

export function captureFailureText(failure:CaptureFailure|undefined,t:(code:CaptureMessageCode,values?:Record<string,string|number>)=>string):string|undefined {
 return failure?t(Object.hasOwn(FAILURE_MESSAGE_NAMESPACES,failure.code)?failure.code:'unknownFailure',Object.hasOwn(FAILURE_MESSAGE_NAMESPACES,failure.code)?failure.values:undefined):undefined;
}

export function isPhotoPreparationFailure(error:unknown):error is CaptureFailureError {return error instanceof CaptureFailureError&&["photoPreparationFailed","photoDecodeFailed","photoExportFailed","photoCanvasFailed"].includes(error.failure.code);}

// Post stays off only when posting cannot work: the photo could not be prepared
// (or is too large) or could not be saved on the device. A dropped connection or
// server error leaves Post on: posting retries those in the background.
const POST_BLOCKING_CODES=["photoPreparationFailed","photoDecodeFailed","photoExportFailed","photoCanvasFailed","the_photo_is_too_large"];
export function isPostBlockingUploadFailure(upload:{state?:string;failure?:CaptureFailure;failureKind?:string}|undefined|null):boolean{
 if(!upload||upload.state!=='failed')return false;
 if(upload.failureKind==='storage')return true;
 return !!upload.failure&&POST_BLOCKING_CODES.includes(upload.failure.code);
}
