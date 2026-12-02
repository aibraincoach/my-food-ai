import {validTimestamp} from './feed-cursor';
export type CollectionCursor={at:string;id:string};
export function encodeCollectionCursor(cursor:CollectionCursor):string{return btoa(JSON.stringify(cursor)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
export function parseCollectionCursor(value:string):CollectionCursor{
 try{
  if(value.length>256||!/^[A-Za-z0-9_-]+$/.test(value))throw Error();
  const row=JSON.parse(atob(value.replace(/-/g,'+').replace(/_/g,'/')));
  if(!row||!validTimestamp(row.at)||typeof row.id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.id))throw Error();
  return{at:row.at,id:row.id};
 }catch{throw Error('Invalid cursor.');}
}
