import {readPhotoSafety,type PhotoSafety} from '@/lib/moderation/photo-safety';
import {photoInputDigest} from '@/lib/moderation/screened-photo';
import {recordScreenedPhotoInputs} from '@/lib/moderation/photo-screen-context';
import {readJapaneseName,withJapaneseNames,japaneseRetrievalInstruction} from '@/lib/mext/context';
import {readWineLabel,wineName,type WineLabel} from '@/lib/intake/wine-label';
// Muse Spark 1.3 item naming and portions (item 9). Non-streaming
// /v1/responses with strict JSON output against the identify schema.
// Server-only: reads MODEL_API_KEY from the environment.
import { readNeedsInput, type NeedsInput } from "@/lib/pipeline/needs-input";
import { MetaApiError, modelProvider, openAiModel } from "./client";
import { createOpenResponse, openIdentifyModel, openWeightsConfigured } from "./open-weights";
import { createResponseRetrying404 } from "./retry404";
import { readInediblePart, type InediblePart } from "@/lib/nutrition/edible-weight";
import { identifyPrompt, identifySchema } from "@/lib/prompts";

export interface IdentifyRegion {
  index: number;
  box: { left: number; top: number; right: number; bottom: number };
  areaFraction: number;
}

export interface IdentifiedItem {
  name_ja?:string;
  wine?:WineLabel|null;
  /** Shown in its own pack with printed words: pack.ts reads them. */
  packed?:boolean;
  /** The part left out of portionGrams because nobody eats it; null when the model left nothing out. */
  inediblePart?:InediblePart|null;
  regionIndex: number | null;
  name: string;
  portionText: string | null;
  portionGrams: number | null;
  confidence: number | null;
}

export interface Identification {model:string;host:"meta"|"baseten"|"openai";openFailed?:boolean}

export interface IdentifiedMeal {
  photoSafety?: PhotoSafety;
  identification?: Identification;
  nutritionLabel?: boolean;
  items: IdentifiedItem[];
  summary: string;
  needsInput: NeedsInput | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function invalidIdentify(): MetaApiError {
  return new MetaApiError(500, "spark: identify output failed validation.");
}

// Validate the parsed JSON against the identify schema shape. Unknown
// region indexes are coerced to null (caption-only) so item 10 never
// attaches a mask path to a region SAM did not return.
function parseIdentifiedMeal(
  text: string,
  knownRegions: Set<number>,
  authorLocale?:string|null
): IdentifiedMeal {
  let payload: unknown;
  try {
    payload = JSON.parse(text) as unknown;
  } catch {
    throw invalidIdentify();
  }
  if (!isRecord(payload)) throw invalidIdentify();
  const { items, summary } = payload;
  if (!Array.isArray(items) || typeof summary !== "string") {
    throw invalidIdentify();
  }
  const out: IdentifiedItem[] = [];
  for (const entry of items) {
    if (!isRecord(entry)) throw invalidIdentify();
    const regionIndex =
      entry.region_index === null || entry.region_index === undefined
        ? null
        : entry.region_index;
    if (regionIndex !== null && typeof regionIndex !== "number") {
      throw invalidIdentify();
    }
    const { name, portion_text, portion_grams, confidence } = entry;
    if (typeof name !== "string") throw invalidIdentify();
    if (
      (portion_text !== null &&
        portion_text !== undefined &&
        typeof portion_text !== "string") ||
      (portion_grams !== null &&
        portion_grams !== undefined &&
        typeof portion_grams !== "number") ||
      (confidence !== null &&
        confidence !== undefined &&
        typeof confidence !== "number")
    ) {
      throw invalidIdentify();
    }
    const index =
      typeof regionIndex === "number" && knownRegions.has(regionIndex)
        ? regionIndex
        : null;
    const wine=readWineLabel(entry.wine);
    out.push({
      ...(authorLocale==='ja'&&readJapaneseName(entry.name_ja)?{name_ja:readJapaneseName(entry.name_ja)!}:{}),
      wine,
      ...(entry.packed===true?{packed:true}:{}),
      ...(entry.inedible_part===undefined?{}:{inediblePart:readInediblePart(entry.inedible_part)}),
      regionIndex: index,
      name: wine?wineName(wine):name,
      portionText:
        typeof portion_text === "string" ? portion_text : null,
      portionGrams:
        typeof portion_grams === "number" ? portion_grams : null,
      confidence: typeof confidence === "number" ? confidence : null,
    });
  }
  return { photoSafety: readPhotoSafety(payload.photo_safety), nutritionLabel: payload.nutrition_label === true, items: out, summary, needsInput: readNeedsInput(payload.needs_input) };
}

function regionLines(regions: IdentifyRegion[]): string {
  if (regions.length === 0) return "(no regions; name from the whole image)";
  return regions
    .map(
      (r) =>
        `${r.index}: [${r.box.left},${r.box.top},${r.box.right},${r.box.bottom}] area ${r.areaFraction.toFixed(3)}`
    )
    .join("\n");
}

export async function identifyItems(
  image: Uint8Array | null,
  mime: string,
  caption: string | null,
  regions: IdentifyRegion[],
  prior = "",
  additionalPhotos:Uint8Array[]=[],
  additionalRegionHints="",
  provider: "meta" | "open" = "meta",
  authorLocale?:string|null
): Promise<IdentifiedMeal> {
  // Caption-only posts have no photo: the call is text-only and every
  // returned item lands in captionOnly (region_index null).
  const content: Record<string, unknown>[] = [];
  const inputDigests: string[]=[];
  const encodedPhoto=(photo:Uint8Array)=>{
    const input=Buffer.from(photo);
    inputDigests.push(photoInputDigest(input));
    return `data:${mime};base64,${input.toString('base64')}`;
  };
  if (image) {
    content.push({
      type: "input_image",
      image_url: encodedPhoto(image),
    });
  }
  for(const photo of additionalPhotos)content.push({type:"input_image",image_url:encodedPhoto(photo)});
  const text =
    `Caption: ${caption && caption.trim() ? caption.trim() : "(none)"}\n` +
    `Regions (index, box left/top/right/bottom in source pixels, area fraction):\n${regionLines(regions)}` + (additionalPhotos.length ? `\nThe attached photos are views of one meal. Name each distinct food once across all views. Return a null region_index for food only visible in additional photos. Additional photo region guidance:\n${additionalRegionHints}` : "");
  const known = new Set(regions.map((r) => r.index));
  // Output allowance is not a work target; low effort avoids discarded warm-up calls.
  const maxTokens = 8192;
  const body = {
      model: "muse-spark-1.3",
      reasoning: { effort: "low" },
      instructions: identifyPrompt + (prior ? `\n${prior}` : "") + (authorLocale==='ja'?japaneseRetrievalInstruction:''),
      input: [
        {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text }, ...content],
        },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "identify",
          schema: withJapaneseNames(identifySchema,authorLocale),
          strict: true,
        },
      },
      max_output_tokens: maxTokens,
    };
  const parseOutput = (out: import('./client').ResponseOutput):IdentifiedMeal => {
    if(out.refusal)throw new MetaApiError(500,"spark: model refused the identify call.");
    if(out.status!=="completed"||out.outputText===null)throw new MetaApiError(500,`spark: identify ended with status ${out.status}.`);
    const parsed=parseIdentifiedMeal(out.outputText,known,authorLocale);
    if(!image&&!additionalPhotos.length)delete parsed.photoSafety;
    return parsed;
  };
  const validate = (out:import('./client').ResponseOutput) => { parseOutput(out); };
  let openFailed=false;
  let identified:IdentifiedMeal|undefined;
  // Under MODEL_PROVIDER=openai every identify uses that one path (RT: no fallback chain).
  if (provider === "open" && openWeightsConfigured() && modelProvider() === "meta") {
    try {
      const out = await createOpenResponse(body, validate);
      identified={...parseOutput(out),identification:{model:openIdentifyModel(),host:"baseten"}};
    } catch { openFailed=true;console.warn("open identify failed; using Meta"); }
  }
  if(!identified){
    const out = await createResponseRetrying404(body,4,{validate});
    identified={...parseOutput(out),identification:modelProvider()==="openai"?{model:openAiModel(),host:"openai",openFailed}:{model:"muse-spark-1.3",host:"meta",openFailed}};
  }
  // Outside the provider fallback catch: a stale DB decision must not cause a
  // second paid identify call or silently turn into successful publication.
  await recordScreenedPhotoInputs(inputDigests,identified.photoSafety);
  return identified;
}
