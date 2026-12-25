import type messages from '../../messages/en.json';
export const CAPTURE_NAMESPACES = ['nutrients','nutrition','api','navigation','errors','card','capture','feed','post','postMenu','thread','hints','days','search','shortcuts','profile','deleted','social','discover','follow','statistics','meds','map','place','support'] as const;
export const PUBLIC_FRONT_NAMESPACES = ['publicFront'] as const;
type CaptureMessages = Pick<typeof messages,typeof CAPTURE_NAMESPACES[number]|typeof PUBLIC_FRONT_NAMESPACES[number]>;
export function pickCaptureMessages(messages:CaptureMessages,includePublicFront=false):CaptureMessages {
 const namespaces=includePublicFront?[...CAPTURE_NAMESPACES,...PUBLIC_FRONT_NAMESPACES]:CAPTURE_NAMESPACES;
 return Object.fromEntries(namespaces.map(namespace=>[namespace,messages[namespace]])) as CaptureMessages;
}
