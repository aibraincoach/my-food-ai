import {configuredR2MediaStore} from '@/lib/media/store/write-server';
import {validateMediaModes} from '@/lib/media/store/read-mode';
import { probeHealth } from "@/lib/health/probe";
import { NextResponse } from "next/server";

const NAMES = [
  "MODEL_API_KEY",
  "FDC_API_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SECRET_KEY",
] as const;

// Returns which production variable names are set (never values).
export async function GET() {
  const result: Record<string, boolean> = {};
  for (const name of NAMES) {
    result[name] = (process.env[name] ?? "").length > 0;
  }
  // Presence only. This does not validate credentials or contact the mirror.
  const r2Configured = Boolean(process.env.R2_ACCOUNT_ID && process.env.R2_BUCKET && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY);
  let media:{r2Configured:boolean;readMode:string;writeMode:string;ok:boolean;reason?:string;configurationError?:string};
  try{media={r2Configured,ok:true,...validateMediaModes(process.env.MEDIA_READ_MODE,process.env.MEDIA_WRITE_MODE)};}
  catch{media={r2Configured,ok:false,reason:'Invalid media read/write configuration',readMode:['supabase','r2'].includes(process.env.MEDIA_READ_MODE??'supabase')?(process.env.MEDIA_READ_MODE??'supabase'):'invalid',writeMode:'invalid',configurationError:'Invalid media read/write configuration'};}
  if(media.ok&&(media.readMode==='r2'||media.writeMode!=='supabase')){
    if(!r2Configured){media.ok=false;media.reason='R2 credentials are missing';}
    else try{const result=await (await configuredR2MediaStore()).probe();if(result.error){media.ok=false;media.reason=(result.error.kind==='denied'||['401','403'].includes(result.error.statusCode??''))?'R2 credentials rejected':'R2 bucket unavailable';}}
    catch{media.ok=false;media.reason='Invalid R2 configuration';}
  }
  const {database, model} = await probeHealth();
  return NextResponse.json({config:result, database, model, media}, {status:database.ok && model.ok && media.ok ? 200 : 503, headers:{"Cache-Control":"no-store"}});
}
