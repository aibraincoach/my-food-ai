import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/posts/items";
import { validEatenAt } from "@/lib/posts/eaten-at";
import { validZone } from "@/lib/posts/days";

// Change when a meal was eaten. The session client keeps row-level security in force; the owner filter is explicit too.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ message_code: "route_ac6a88b19530" }, { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ message_code: "route_6798c08ac231" }, { status: 404 });
  const body = await request.json().catch(() => null) as { eaten_at?: unknown; timeZone?: unknown } | null;
  const eatenAt = validEatenAt(body?.eaten_at);
  if (!eatenAt) return NextResponse.json({ message_code: "route_d983523f85b4" }, { status: 400 });
  const zone = validZone(typeof body?.timeZone === "string" ? body.timeZone : undefined);
  // #1810: on a grouped meal every photo moves by the same amount atomically,
  // and the change is refused if any shifted photo would leave the valid range or two local days.
  const { data, error } = await supabase.rpc("shift_meal_eaten_at", { p_post_id: id, p_eaten_at: eatenAt, p_time_zone: zone });
  if (error) {
    if (error.code === "42501") return NextResponse.json({ message_code: "route_6798c08ac231" }, { status: 404 });
    // validEatenAt already rejects future and too-old times; 22023 here is the
    // group refusal (a shifted photo out of range or spanning two local days).
    if (error.code === "22023") return NextResponse.json({ message_code: "route_6f4458352e2c" }, { status: 400 });
    return NextResponse.json({ message_code: "route_6f4458352e2c" }, { status: 500 });
  }
  if (!data || typeof data !== "object") return NextResponse.json({ message_code: "route_6798c08ac231" }, { status: 404 });
  return NextResponse.json({ eaten_at: (data as { eaten_at?: string }).eaten_at ?? eatenAt, updated: (data as { updated?: number }).updated ?? 1 });
}
