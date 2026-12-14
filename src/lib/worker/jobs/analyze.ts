import {photosInAttachmentScope} from '@/lib/pipeline/attachment-photo-scope';
import {cocktailFromCaption} from '@/lib/intake/cocktail-recipes';
import {cocktailNamedPost} from '@/lib/pipeline/cocktail';
import { sendPostPush } from "@/lib/push/send";
import { findPrior } from "@/lib/pipeline/prior";
import type { JobHandler } from "@/lib/worker/handlers";
import { analyzePost } from "@/lib/pipeline/analyze";
import { ioError } from "@/lib/worker/errors";
import { persistAnalysis, markReady, refreshOperatorSavedMeal } from "@/lib/pipeline/persist";

export async function analyzeMeal(
  admin: Parameters<JobHandler>[0], job: Parameters<JobHandler>[1], requiredPhotoId?: string,
): Promise<void> {
  if (!job.post_id) throw new Error("analyze: job has no post.");
  const {data:post,error,status}=await admin.from("posts").select("analysis_initialized_at,question,user_id,caption").eq("id",job.post_id).maybeSingle();
  if(error)throw ioError("Initial analysis state could not be read.",error,status);
  if(!post)throw new Error("analyze: post not found.");
  const {data:photos,error:photoCountError,status:photoCountStatus}=await photosInAttachmentScope(admin.from('post_media').select('id,not_eaten').eq('post_id',job.post_id).eq('kind','photo').eq('attachment_analysis_failed',false));
  if(photoCountError)throw ioError('Meal photos could not be counted.',photoCountError,photoCountStatus);
  const photoCount=photos?.filter(photo=>!photo.not_eaten).length??0;
  const hasNotEaten=photos?.some(photo=>photo.not_eaten)??false;
  async function queueRemainder(){const {error,status}=await admin.rpc('queue_post_remainder',{p_post_id:job.post_id,p_job_id:job.id});if(error)throw ioError('Not-eaten work could not be queued.',error,status);}
  // #626: a retry after the question transaction committed sends the question, not a plain ready push.
  if(post.analysis_initialized_at){const asked=(post.question as {question?:unknown}|null)?.question;const question=typeof asked==="string"?asked:null;const ready=await markReady(job.post_id,admin,job.id,{notify:!hasNotEaten&&!question,saveMeal:!hasNotEaten});if(ready&&question)await sendPostPush(admin,job.post_id,question);await queueRemainder();return;}
  // #984: an operator re-analysis (scripts/numbers/12-reanalyse.sql) exists because stored numbers are
  // in doubt, so it takes neither a hint nor a copy from an earlier meal; that meal may be wrong too.
  const cocktail=cocktailFromCaption(post.caption,(photos?.length??0)>0);
  const prior = cocktail||(photoCount??0)>1||"operator" in job.payload?null:await findPrior(admin,job.post_id);
  const named = cocktail?cocktailNamedPost(job.post_id,post.user_id,cocktail):await analyzePost(admin, job.post_id, prior?.hint,job.id,undefined,requiredPhotoId);
  named.hasNotEaten=hasNotEaten;
  await persistAnalysis(admin, named, named.labelNutrition?[named.labelNutrition]:undefined, job.id);
  await refreshOperatorSavedMeal(admin, job);
  if (named.needsInput && !named.questionShown) await sendPostPush(admin, job.post_id, named.needsInput.question);
  else await queueRemainder();
}

export default analyzeMeal;
