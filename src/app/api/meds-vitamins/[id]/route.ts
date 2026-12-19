import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/posts/items";
import { parseMedInput } from "@/lib/meds/meds";
import { deleteMedEntry, updateMedEntry } from "@/lib/meds/store";

// The session client keeps RLS in force; the explicit user_id filter is kept too.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ message_code: "medsEntryNotFound" }, { status: 404 });
  const body = await request.json().catch(() => null);
  const input = parseMedInput(body);
  if (!input) return NextResponse.json({ message_code: "medsEntryInvalid" }, { status: 400 });
  try {
    const entry = await updateMedEntry(db, user.id, id, input);
    if (!entry) return NextResponse.json({ message_code: "medsEntryNotFound" }, { status: 404 });
    return NextResponse.json({ entry }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if ((error as {code?: string})?.code === '22023') return NextResponse.json({ message_code: "medsEntryInvalid" }, { status: 400 });
    return NextResponse.json({ message_code: "medsEntrySaveFailed" }, { status: 503 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ message_code: "medsEntryNotFound" }, { status: 404 });
  try {
    const removed = await deleteMedEntry(db, user.id, id);
    if (!removed) return NextResponse.json({ message_code: "medsEntryNotFound" }, { status: 404 });
    return new Response(null, { status: 204 });
  } catch {
    return NextResponse.json({ message_code: "medsEntryDeleteFailed" }, { status: 503 });
  }
}

function unauthorized() {
  return NextResponse.json({ message_code: "route_ac6a88b19530" }, { status: 401 });
}
