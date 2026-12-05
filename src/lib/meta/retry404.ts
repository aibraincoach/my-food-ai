import {workerDeadlineSignal} from '@/lib/worker/budget';
import { abortableDelay, createResponse, MetaApiError, type ResponseOutput, type CreateResponseOptions } from "@/lib/meta/client";

// The gateway returns transient empty-body 404s on non-streaming POSTs. 429 and 5xx belong to the
// worker's retry policy; any other 404 would be a real missing resource, so only this one is retried here.
export async function createResponseRetrying404(body: Record<string, unknown>, attempts = 4, options: Omit<CreateResponseOptions,'empty404Retries'> = {}): Promise<ResponseOutput> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await createResponse(body,{...options,empty404Retries:attempt});
    } catch (error) {
      if (!(error instanceof MetaApiError && error.status === 404 && error.responseBodyReceived && error.body.trim() === "") || attempt >= attempts - 1) throw error;
      await abortableDelay(1000 * (attempt + 1),workerDeadlineSignal(options.signal));
    }
  }
}
