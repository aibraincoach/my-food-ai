import {belongsToAnother,OTHER_SIGN_IN} from '@/lib/auth/claimed-owner';
import {withModelBudget} from '@/lib/limits/model-budget';
import {serviceMediaStore} from '@/lib/media/store/supabase-server';
import { capUser } from "@/lib/limits/user-cap";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readNutritionLabel } from "@/lib/meta/label";
export async function POST(request:Request){
 const client=await createClient();const {data:{user}}=await client.auth.getUser();
 if(!user)return NextResponse.json({message_code: "route_ac6a88b19530"},{status:401});
 const body=await request.json().catch(()=>null);const path=body?.photo_path;
 if(belongsToAnother(body?.owner_id,user.id))return NextResponse.json(OTHER_SIGN_IN,{status:403});
 const capped = await capUser(user.id,"label",undefined,{anonymous:user.is_anonymous===true}); if (capped) return capped;
 if(typeof path!=="string"||!new RegExp(`^${user.id}/[0-9a-f-]{36}/0[.]jpg$`).test(path))return NextResponse.json({message_code: "route_315d69d0b774"},{status:400});
 const admin=createAdminClient();
 const {data:photo,error}=await serviceMediaStore(admin).download(path);
 if(error||!photo||photo.size>20*1024*1024)return NextResponse.json({message_code: "route_16b7bffc583d"},{status:400});
 try{
  const bytes=new Uint8Array(await photo.arrayBuffer());
  const reading=await (user.is_anonymous?withModelBudget(admin,{userId:user.id},()=>readNutritionLabel(bytes)):readNutritionLabel(bytes));
  const {data,error:saveError}=await admin.from("label_readings").insert({user_id:user.id,photo_path:path,reading}).select("id").single();
  if(saveError)throw Error("The reading could not be saved.");
  return NextResponse.json({reading_id:data.id,reading});
 }catch{return NextResponse.json({message_code: "route_80f004ed235a"},{status:502});}
}
