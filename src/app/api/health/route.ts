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
  let media:{r2Configured:boolean;readMode:string;writeMode:string;configurationError?:string};
  try{media={r2Configured,...validateMediaModes(process.env.MEDIA_READ_MODE,process.env.MEDIA_WRITE_MODE)};}
  catch{media={r2Configured,readMode:['supabase','r2'].includes(process.env.MEDIA_READ_MODE??'supabase')?(process.env.MEDIA_READ_MODE??'supabase'):'invalid',writeMode:'invalid',configurationError:'Invalid media read/write configuration'};}
  const {database, model} = await probeHealth();
  return NextResponse.json({config:result, database, model, media}, {status:database.ok && model.ok && !media.configurationError ? 200 : 503, headers:{"Cache-Control":"no-store"}});
}
