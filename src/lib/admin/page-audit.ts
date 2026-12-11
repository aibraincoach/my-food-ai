import {adminUuid} from './content-projection';
export function adminPageSurface(path:string){
 const p=path.replace(/\/$/,'');
 if(p==='/admin')return{surface:'overview',target:null,object:null};
 if(p==='/admin/people')return{surface:'people',target:null,object:null};
 if(p==='/admin/access'||p==='/admin/audit')return{surface:'overview',target:null,object:null};
 if(p==='/admin/errors')return{surface:'errors',target:null,object:null};
 if(p==='/admin/freeze-reports')return{surface:'errors',target:null,object:null};
 const feed=p.match(/^\/admin\/people\/([^/]+)\/feed$/);if(feed&&adminUuid(feed[1]))return{surface:'feed',target:feed[1],object:null};
 const person=p.match(/^\/admin\/people\/([^/]+)$/);if(person&&adminUuid(person[1]))return{surface:'person',target:person[1],object:null};
 const post=p.match(/^\/admin\/posts\/([^/]+)$/);if(post&&adminUuid(post[1]))return{surface:'trace',target:null,object:post[1]};
 return null;
}
export async function auditAdminPage(actor:string,path:string,write:(args:{p_actor:string;p_target:string|null;p_surface:string;p_object:string|null})=>Promise<{error:unknown}>){const view=adminPageSurface(path);if(!view)return false;try{const{error}=await write({p_actor:actor,p_target:view.target,p_surface:view.surface,p_object:view.object});return !error;}catch{return false;}}
