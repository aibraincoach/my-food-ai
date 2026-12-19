import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { parseMedInput } from "@/lib/meds/meds";
import { insertMedEntry, readRecentMedNames } from "@/lib/meds/store";

// Meds & vitamins entries are owner-only and never go through the meal
// analyser, model calls, posts or jobs. The session client keeps RLS in force.
export async function GET() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ message_code: "route_ac6a88b19530" }, { status: 401 });
  try {
    return NextResponse.json({ recent: await readRecentMedNames(db, user.id) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ message_code: "medsRecentFailed" }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ message_code: "route_ac6a88b19530" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const input = parseMedInput(body);
  if (!input) return NextResponse.json({ message_code: "medsEntryInvalid" }, { status: 400 });
  try {
    const entry = await insertMedEntry(db, user.id, input);
    return NextResponse.json({ entry }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if ((error as {code?: string})?.code === '22023') return NextResponse.json({ message_code: "medsEntryInvalid" }, { status: 400 });
    return NextResponse.json({ message_code: "medsEntrySaveFailed" }, { status: 503 });
  }
}
