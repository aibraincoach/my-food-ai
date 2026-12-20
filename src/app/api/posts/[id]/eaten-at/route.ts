import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/posts/items";
import { validEatenAt } from "@/lib/posts/eaten-at";
import { readMealGroupLinks } from "@/lib/meal-groups/reads";
import { dateInZone, validZone } from "@/lib/posts/days";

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
  const { data: current, error: readError } = await supabase.from("posts").select("id,eaten_at,render_time_zone").eq("id", id).eq("user_id", user.id).is("deleted_at", null).maybeSingle();
  if (readError) return NextResponse.json({ message_code: "route_6f4458352e2c" }, { status: 500 });
  if (!current) return NextResponse.json({ message_code: "route_6798c08ac231" }, { status: 404 });
  // #1810 Part 2: Edit time on a grouped meal moves every photo by the same
  // amount and refuses a change that would put the sitting on two days.
  const links = await readMealGroupLinks(supabase, [id]);
  const link = links.get(id);
  if (link && link.postIds.length > 1) {
    const zone = validZone(typeof body?.timeZone === "string" ? body.timeZone : (current as { render_time_zone?: string | null }).render_time_zone);
    const delta = Date.parse(eatenAt) - Date.parse(current.eaten_at);
    const { data: members, error: memberError } = await supabase.from("posts").select("id,eaten_at").in("id", link.postIds).eq("user_id", user.id).is("deleted_at", null);
    if (memberError) return NextResponse.json({ message_code: "route_6f4458352e2c" }, { status: 500 });
    if (!members || members.length !== link.postIds.length) return NextResponse.json({ message_code: "route_6798c08ac231" }, { status: 404 });
    const moved = members.map(member => ({ id: member.id, eaten_at: new Date(Date.parse(member.eaten_at) + delta).toISOString() }));
    if (new Set(moved.map(member => dateInZone(member.eaten_at, zone))).size !== 1) {
      return NextResponse.json({ message_code: "route_d983523f85b4" }, { status: 400 });
    }
    for (const member of moved) {
      const { error } = await supabase.from("posts").update({ eaten_at: member.eaten_at }).eq("id", member.id).eq("user_id", user.id);
      if (error) return NextResponse.json({ message_code: "route_6f4458352e2c" }, { status: 500 });
    }
    return NextResponse.json({ eaten_at: eatenAt, updated: moved.length });
  }
  const { data, error } = await supabase.from("posts").update({ eaten_at: eatenAt }).eq("id", id).eq("user_id", user.id).select("id").maybeSingle();
  if (error) return NextResponse.json({ message_code: "route_6f4458352e2c" }, { status: 500 });
  if (!data) return NextResponse.json({ message_code: "route_6798c08ac231" }, { status: 404 });
  return NextResponse.json({ eaten_at: eatenAt });
}
