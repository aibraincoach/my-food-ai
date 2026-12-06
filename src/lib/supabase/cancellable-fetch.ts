function composeSignals(signals: readonly AbortSignal[]) {
  const controller = new AbortController();
  const listeners: Array<{signal: AbortSignal; listener: () => void}> = [];
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const {signal, listener} of listeners) signal.removeEventListener('abort', listener);
    listeners.length = 0;
  };
  const abort = (source: AbortSignal) => { dispose(); controller.abort(source.reason); };
  const aborted = signals.find(signal => signal.aborted);
  if (aborted) abort(aborted);
  else for (const signal of signals) {
    const listener = () => abort(signal);
    listeners.push({signal, listener});
    signal.addEventListener('abort', listener, {once: true});
  }
  return {signal: controller.signal, dispose};
}

function releaseAfterBody(body: ReadableStream<Uint8Array>, dispose: () => void) {
  const reader = body.getReader();
  let ended = false;
  const finish = () => { ended = true; dispose(); reader.releaseLock(); };
  return new ReadableStream<Uint8Array>({
    async pull(target) {
      try {
        const {done, value} = await reader.read();
        if (ended) return;
        if (done) { finish(); target.close(); }
        else target.enqueue(value);
      } catch (error) {
        if (!ended) { finish(); target.error(error); }
      }
    },
    async cancel(reason) {
      if (ended) return;
      ended = true;
      dispose();
      try { await reader.cancel(reason); } finally { reader.releaseLock(); }
    },
  });
}

/** Keep cancellation through response-body consumption, in Node and Edge. */
export async function fetchWithSignals(request: typeof fetch, input: RequestInfo | URL, init: RequestInit | undefined, clientSignal: AbortSignal): Promise<Response> {
  // Most SDK reads have only the client deadline: no forwarding listeners needed.
  if (!init?.signal || init.signal === clientSignal) return request(input, {...init, signal: clientSignal});
  const combined = composeSignals([clientSignal, init.signal]);
  try {
    const response = await request(input, {...init, signal: combined.signal});
    if (!response.body) { combined.dispose(); return response; }
    const wrapped = new Response(releaseAfterBody(response.body, combined.dispose), {
      status: response.status, statusText: response.statusText, headers: response.headers,
    });
    Object.defineProperties(wrapped, {
      url: {value: response.url}, redirected: {value: response.redirected}, type: {value: response.type},
    });
    return wrapped;
  } catch (error) { combined.dispose(); throw error; }
}
