import {serviceMediaStore} from '@/lib/media/store/supabase-server';
import {randomUUID} from 'node:crypto';
import {serviceWriteMediaStore,mediaDualWriteEnabled} from '@/lib/media/store/write-server';
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NamedRegion } from "./analyze";
import { outlinePngFromRegion } from "./masks";

export const MASK_UPLOAD_CONCURRENCY = 4;

// Only selected regions are referenced by persisted items. Bound buffers and
// uploads, and settle every started upload before the caller can publish/retry.
export async function uploadSelectedMasks(
  admin: SupabaseClient,
  regions: NamedRegion[],
  width: number,
  height: number,
  maskJobId?: string,
): Promise<void> {
  const selected = regions.filter(region => region.item);
  const dual=mediaDualWriteEnabled();
  if(dual){
    const version = randomUUID();
    const directory = maskJobId ? `${maskJobId}/${version}` : version;
    for(const region of selected){
      const match = /\/masks\/(?:[a-f0-9-]{36}\/){0,2}([0-9]+[.]png)$/.exec(region.maskPath);
      if (!match) throw Error('Invalid selected mask path');
      region.maskPath = region.maskPath.slice(0, match.index) + `/masks/${directory}/${match[1]}`;
    }
  }
  // Keep off-mode uploads synchronous up to the SDK's own first await.
  const store=dual?await serviceWriteMediaStore(admin):serviceMediaStore(admin);
  let cursor = 0;
  let failed = false;
  let failure: unknown;
  const lane = async () => {
    while (!failed) {
      const index = cursor++;
      if (index >= selected.length) return;
      const region = selected[index];
      try {
        const png = outlinePngFromRegion(region, width, height);
        const { error } = await store.put(region.maskPath, png, {
          contentType: "image/png", upsert: !dual,
        });
        if (error) throw new Error(`analyze: mask upload failed: ${error.message}`, { cause: error });
      } catch (error) {
        if (!failed) { failed = true; failure = error; }
      }
    }
  };
  await Promise.allSettled(Array.from({ length: Math.min(selected.length, MASK_UPLOAD_CONCURRENCY) }, lane));
  if (failed) throw failure;
}
