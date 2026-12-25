import { lookupOpenFoodFacts } from "./open-food-facts";
import { createAdminClient } from "@/lib/supabase/admin";
import { gtinCandidates, lookupBarcode } from "./barcode";
import { completeLabelCorrection, mergeProduct, type BarcodeCorrection, type BarcodeProduct, type ProductSource } from "./barcode-product";
import { chooseProduct, completeProduct } from "./barcode-choice";
import { abortSignals } from "@/lib/cancellation";

// With a complete product in hand, a scan waits this long in total for USDA's answer before going on without it.
export const USDA_WAIT_MS = 8000;

type Answer = { product: BarcodeProduct | null; error?: unknown };
const settle = (lookup: Promise<BarcodeProduct | null>): Promise<Answer> => lookup.then(product => ({ product }), error => ({ product: null, error }));

/** Asks USDA and Open Food Facts together. A service that is down counts as having no record; it is an error only when no product was found. */
async function lookupBoth(gtin: string, source?: ProductSource): Promise<BarcodeProduct | null> {
  // Saving a scan uses the record the person was shown, never the other service's numbers. If that service is down, the
  // save is tried again; if it no longer has the record, the save is refused and the person can scan again.
  if (source) return source === "off" ? lookupOpenFoodFacts(gtin) : lookupBarcode(gtin);
  const started = Date.now(), stop = new AbortController();
  const asked = settle(lookupBarcode(gtin, stop.signal));
  const off = await settle(lookupOpenFoodFacts(gtin));
  let usda: Answer;
  if (completeProduct(off.product)) {
    const limit = abortSignals.scope([], Math.max(1, USDA_WAIT_MS - (Date.now() - started)));
    const end = () => stop.abort(limit.signal.reason);
    limit.signal.addEventListener("abort", end, { once: true });
    try { usda = await asked; } finally { limit.signal.removeEventListener("abort", end); limit.dispose(); }
  } else usda = await asked;
  const product = chooseProduct(usda.product, off.product);
  if (!product) { const failed = usda.error ?? off.error; if (failed) throw failed; }
  return product;
}

export async function resolveProduct(raw: string, userId: string, options: { withoutLookup?: boolean; source?: ProductSource } = {}) {
  const gtin = gtinCandidates(raw)[0]?.padStart(14,"0");
  if (!gtin) return null;
  const admin = createAdminClient();
  const [personal, shared] = await Promise.all([
    admin.from("barcode_corrections").select("name,pack_amount,pack_unit,serving_amount,serving_unit,per_100,source").eq("gtin",gtin).eq("user_id",userId).maybeSingle(),
    admin.rpc("barcode_shared_name",{p_gtin:gtin}),
  ]);
  if (personal.error || shared.error) throw new Error("Product corrections could not be read.");
  const own = personal.data as BarcodeCorrection | null;
  // A complete label correction is usable even if FDC has no record or is offline.
  if(options.withoutLookup)return mergeProduct(gtin,null,own,shared.data as string|null);
  let base = null;
  try { base = await lookupBoth(gtin, options.source); } catch (error) { if (!completeLabelCorrection(own)) throw error; }
  return mergeProduct(gtin,base,own,shared.data as string|null);
}
