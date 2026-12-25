import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export type CapRoute = "label" | "transcribe" | "fdc_search" | "fdc_barcode" | "post" | "correct" | "search" | "sign_upload" | "agent_connection";

/** The owner chose availability when the counter itself is unavailable. */
export async function capUser(userId: string, route: CapRoute, db = createAdminClient(), options:{anonymous?:boolean}={}): Promise<NextResponse | null> {
  try {
    const { data, error } = await db.rpc("user_hit", { p_user_id: userId, p_route: route });
    if (error) {
      console.error(`user cap check failed ${route}`);
      return options.anonymous?NextResponse.json({message_code:"unknownFailure"},{status:503}):null;
    }
    if(options.anonymous&&typeof data!=="boolean")return NextResponse.json({message_code:"unknownFailure"},{status:503});
    if (data === false) {
      if(options.anonymous)return NextResponse.json({message_code:"anonymousJoinRequired"},{status:403,headers:{"Cache-Control":"private, no-store"}});
      const now = Date.now();
      const seconds = Math.max(1, Math.ceil((Math.floor(now / 3_600_000) * 3_600_000 + 3_600_000 - now) / 1000));
      return NextResponse.json({ message_code: route === "search" ? "searchLimitReached" : "route_e4b3b1ea79cb" }, {
        status: 429,
        headers: { "Retry-After": String(seconds), "Cache-Control": "private, no-store" },
      });
    }
  } catch {
    console.error(`user cap check failed ${route}`);
    if(options.anonymous)return NextResponse.json({message_code:"unknownFailure"},{status:503});
  }
  return null;
}
