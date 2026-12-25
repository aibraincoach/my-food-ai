import {abortSignals} from '@/lib/cancellation';
import {machineMessage} from '@/i18n/machine-messages';
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { queueTick } from "@/lib/queue/tick";
import { LEASE_TTL_SECONDS, activeLeaseSlot } from "@/lib/queue/lease";
import { deliverDueGroupNotifications } from "@/lib/meal-groups/notify";
import { maintainFdcOutage } from "@/lib/fdc/outage";

// Public, idempotent tick: queues work and hands draining to /api/jobs/drain.
export const maxDuration = 300;

const bootAt = Date.now();
let served = false;

export async function GET(request: Request) {
  const cold = !served; served = true;
  if (cold) console.info("tick cold", Date.now() - bootAt);
  const headers = {"x-tick-cold": cold ? "1" : "0"};
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return NextResponse.json({ error: machineMessage("route_423154fc3564") }, { status: 503, headers });
  }
  try {
    // USDA outage maintenance runs on the existing tick before the queue depth
    // is read: one-time recovery, then at most one light probe every five
    // minutes while meals wait. A release makes the released jobs due for this
    // same tick's queue check.
    try {
      await maintainFdcOutage(admin);
    } catch (e) {
      console.error("fdc outage maintenance failed", e instanceof Error ? e.message : "error");
    }
    const holder = randomUUID();
    const status = await queueTick(admin, holder, LEASE_TTL_SECONDS);
    if (status.started) {
      const drainUrl = new URL("/api/jobs/drain", request.url);
      drainUrl.searchParams.set("holder", holder);
      // #1810: one grouping notification per sitting, 30 minutes after its last
      // photo. Two workers can run at once, and only the one in slot 1 sends, so overlapping ticks
      // never send the same sitting twice. The slot is read before the drain starts, because a short
      // drain gives it up. Delivery runs beside the drain, so a slow push provider cannot delay queue work.
      after(async () => {
        const failed = (e: unknown) => { console.error("meal group notification failed", e instanceof Error ? e.message : "error"); };
        const slot = await activeLeaseSlot(admin, holder).catch(failed);
        await Promise.all([
          slot === 1 ? deliverDueGroupNotifications(admin).catch(failed) : undefined,
          fetch(drainUrl, { cache: "no-store", signal: abortSignals.timeout(290_000) })
            .then((response) => { if (!response.ok) throw new Error(machineMessage("route_47313c1f0c16",{"v0":response.status})); }),
        ]);
      });
    }
    return NextResponse.json({
      queued: status.queued,
      running: status.running,
      traffic: status.traffic,
    }, { headers });
  } catch (e) {
    // Public address: the real error goes to the log only.
    console.error("tick failed", e instanceof Error ? e.message : "error");
    return NextResponse.json(
      { error: machineMessage("route_a61f18c241a5") },
      { status: 500, headers }
    );
  }
}
