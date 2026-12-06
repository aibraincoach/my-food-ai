/** Cancellation shared by browsers, Edge middleware and Node, without newer static signal APIs. */
export function composeSignals(signals: readonly AbortSignal[], timeoutMs?: number) {
  if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647)) {
    throw new RangeError('Cancellation timeout must be an integer between 0 and 2147483647 milliseconds');
  }
  const controller = new AbortController();
  const listeners: Array<{signal: AbortSignal; listener: () => void}> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (timer !== undefined) clearTimeout(timer);
    for (const {signal, listener} of listeners) signal.removeEventListener('abort', listener);
    listeners.length = 0;
  };
  const abort = (reason?: unknown) => { dispose(); controller.abort(reason); };
  const aborted = signals.find(signal => signal.aborted);
  if (aborted) abort(aborted.reason);
  else {
    for (const signal of new Set(signals)) {
      const listener = () => abort(signal.reason);
      listeners.push({signal, listener});
      signal.addEventListener('abort', listener, {once: true});
    }
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), timeoutMs);
      // Node deadlines must not keep an otherwise finished worker alive.
      if (typeof timer === 'object') timer.unref?.();
    }
  }
  return {signal: controller.signal, dispose, abort};
}

export const abortSignals = {
  any: (signals: readonly AbortSignal[]) => composeSignals(signals).signal,
  timeout: (milliseconds: number) => composeSignals([], milliseconds).signal,
  scope: (signals: readonly AbortSignal[], milliseconds?: number) => composeSignals(signals, milliseconds),
};
