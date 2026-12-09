import {AGENT_LIMITS,AGENT_ERROR_STATUS} from './contract';
import { AgentError } from './tokens';
/** Bound raw bytes before decoding or retaining the body. A multibyte payload
 * must not bypass the same cap as an ASCII request. */
export async function readAgentText(request: Request, maxBytes = AGENT_LIMITS.bodyBytes): Promise<string> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new AgentError("route_66228a295b6f", AGENT_ERROR_STATUS.tooLarge);
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally { reader.releaseLock(); }
}
