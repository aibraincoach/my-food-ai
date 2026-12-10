import {withModelBudget} from '@/lib/limits/model-budget';
import {createAdminClient} from '@/lib/supabase/admin';
import { capUser } from "@/lib/limits/user-cap";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { gtinCandidates } from "@/lib/fdc/barcode";
import { resolveProduct } from "@/lib/fdc/barcode-resolver";
import { ApiError } from "@/lib/worker/errors";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ message_code: "route_ac6a88b19530" }, { status: 401 });
 const capped = await capUser(user.id,"fdc_barcode",undefined,{anonymous:user.is_anonymous===true}); if (capped) return capped;
  const code = new URL(request.url).searchParams.get("code")?.trim() ?? "";
  if (!gtinCandidates(code).length) return NextResponse.json({ message_code: "route_661101eb9543" }, { status: 400 });
  try {
    const product = await (user.is_anonymous?withModelBudget(createAdminClient(),{userId:user.id},()=>resolveProduct(code,user.id)):resolveProduct(code,user.id));
    if (!product) return NextResponse.json({ message_code: "route_260cc698d1c0" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
    return NextResponse.json({ product }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json({ message_code: "route_fc3f44ef874c" }, { status: error instanceof ApiError && error.status === 429 ? 429 : 502 });
  }
}
