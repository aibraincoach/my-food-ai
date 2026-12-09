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
  const configuredMode = process.env.MEDIA_WRITE_MODE ?? 'supabase';
  const writeMode = configuredMode === 'supabase' || configuredMode === 'dual' ? configuredMode : 'invalid';
  const {database, model} = await probeHealth();
  return NextResponse.json({config:result, database, model, media:{r2Configured, writeMode}}, {status:database.ok && model.ok ? 200 : 503, headers:{"Cache-Control":"no-store"}});
}
