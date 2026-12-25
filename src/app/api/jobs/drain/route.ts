import {abortSignals} from '@/lib/cancellation';
import {machineMessage} from '@/i18n/machine-messages';
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { activeLeaseSlot } from "@/lib/queue/lease";
import { runWorker } from "@/lib/worker/drain";

export const maxDuration = 300;

export async function GET(request: Request) {
  const holder = new URL(request.url).searchParams.get("holder");
  if (!holder) return NextResponse.json({ error: machineMessage("route_cd5a3ccf711c") }, { status: 400 });
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return NextResponse.json({ error: machineMessage("route_423154fc3564") }, { status: 503 });
  }
  try {
    if ((await activeLeaseSlot(admin, holder)) === null) {
      return NextResponse.json({ error: machineMessage("route_a9503f04e5ab") }, { status: 409 });
    }
    await runWorker(admin, holder, async () => {
      const response = await fetch(new URL("/api/jobs/tick", request.url), {
        cache: "no-store",
        signal: abortSignals.timeout(10_000),
      });
      if (!response.ok) throw new Error(machineMessage("route_5935b5454120",{"v0":response.status}));
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    // Public address: the real error goes to the log only.
    console.error("drain failed", e instanceof Error ? e.message : "error");
    return NextResponse.json(
      { error: machineMessage("route_938bb7a3785c") },
      { status: 500 }
    );
  }
}
