import webpush from "web-push";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCurrentItems, sumNutrition } from "../nutrition/totals";
import { wrongNumberReportEligible } from "@/lib/reports/wrong-number-eligible";
import { buildReadyMessage } from "./ready-message";

export function validSubscription(value: unknown): value is webpush.PushSubscription {
  if (!value || typeof value !== "object") return false;
  const subscription = value as webpush.PushSubscription;
  try {
    const url = new URL(subscription.endpoint);
    return typeof subscription.endpoint === "string" && subscription.endpoint.length <= 4096 &&
      url.protocol === "https:" && !url.port && !url.username && !url.password && (
        // #2036: Chrome Beta, Dev and Canary and Chromium builds get jmt17 (Chromium's push_messaging_constants.cc).
        url.hostname === "fcm.googleapis.com" || url.hostname === "jmt17.google.com" || url.hostname === "web.push.apple.com" ||
        url.hostname === "updates.push.services.mozilla.com" || url.hostname.endsWith(".notify.windows.com")
      ) && /^[A-Za-z0-9_-]{87}$/.test(subscription.keys?.p256dh ?? "") && /^[A-Za-z0-9_-]{22}$/.test(subscription.keys?.auth ?? "");
  } catch { return false; }
}

// Delivery is optional: a push outage must never invalidate meal analysis.
export async function sendPostPush(admin: SupabaseClient, postId: string, question?: string): Promise<void> {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return;
  try {
    const { data: post, error } = await admin.from("posts").select("user_id,status,needs_input,question,active_job_id,author_locale,caption").eq("id", postId).maybeSingle();
    if (error || !post) return;
    // #1001: an operator re-analysis or re-match (scripts/numbers; its job payload carries "operator") is
    // maintenance on a meal the person already saw, so it never notifies. The job that publishes the meal is
    // still the meal's active job here; a job that cannot be read does not stop an ordinary notification.
    if (post.active_job_id) {
      const { data: job } = await admin.from("jobs").select("payload").eq("id", post.active_job_id).maybeSingle();
      const payload = (job as { payload?: unknown } | null)?.payload;
      if (payload && typeof payload === "object" && "operator" in payload) return;
    }
    // Persistence may have queued an answer submitted during the model call.
    // Notify only the state that actually survived that transaction.
    if (question !== undefined) {
      // Held: the meal waits for the answer. Beside: the meal is published and the question sits next to it.
      const held = post.status === "needs_input" && post.needs_input?.question === question;
      const beside = post.status === "ready" && post.question?.question === question;
      if (!held && !beside) return;
    } else if (post.status !== "ready") return;
    const { data: subscriptions, error: subscriptionError } = await admin.from("push_subscriptions")
      .select("id,endpoint,keys").eq("user_id", post.user_id);
    if (subscriptionError || !subscriptions?.length) return;
    // RT (Dec 18): the finished-meal push names the detected food(s) and their calories and protein
    // (author_locale decides EN/JA; missing numbers say unavailable). The question push still carries its
    // title only. Payload keys stay {title, body, postId}; no photo or question text.
    let payload: string;
    if (question !== undefined) {
      payload = JSON.stringify({ title: "Your meal needs a reply", postId });
    } else {
      const locale = post.author_locale === "ja" ? "ja" : "en";
      let message: { title: string; body: string };
      try {
        const items = await getCurrentItems(admin, postId);
        message = buildReadyMessage({ locale, items, totals: sumNutrition(items), caption: post.caption ?? null });
      } catch {
        // A failed item read still notifies, with the fallback title and both unavailable phrases.
        message = buildReadyMessage({ locale, items: [], totals: { calories: null, protein_g: null }, caption: null });
      }
      const {data: revision}=await admin.rpc('feedback_revision',{p_post_id:postId});
      const report=wrongNumberReportEligible(post.status,revision?.modelCommentId);
      payload = JSON.stringify({title: message.title, body: message.body, postId, ...(report?{report:true}:{})});
    }
    await Promise.all(subscriptions.map(async (subscription) => {
      if (!validSubscription(subscription)) return;
      try {
        await webpush.sendNotification({ endpoint: subscription.endpoint, keys: subscription.keys }, payload,
          { vapidDetails: { subject, publicKey, privateKey }, TTL: 3600, timeout: 10000 });
      } catch (error) {
        if (typeof error === "object" && error !== null && "statusCode" in error && (error.statusCode === 410 || error.statusCode === 404)) {
          await admin.from("push_subscriptions").delete().eq("id", subscription.id).eq("user_id", post.user_id);
        }
      }
    }));
  } catch { /* Push is best-effort; never log private endpoints or keys. */ }
}
