type Subscription = (reason: unknown) => void;
const sources = new WeakMap<AbortSignal, {callbacks: Set<Subscription>; listener: () => void}>();

/** One forwarding listener per source, including many concurrent operations. */
function subscribe(source: AbortSignal, callback: Subscription): () => void {
  let entry = sources.get(source);
  if (!entry) {
    const callbacks = new Set<Subscription>();
    const listener = () => {
      source.removeEventListener('abort', listener);
      sources.delete(source);
      const pending = [...callbacks];
      callbacks.clear();
      let failed = false;
      let firstError: unknown;
      for (const notify of pending) {
        try { notify(source.reason); }
        catch (error) { if (!failed) { failed = true; firstError = error; } }
      }
      // A failing consumer must not prevent the rest from receiving cancellation.
      if (failed) throw firstError;
    };
    entry = {callbacks, listener};
    sources.set(source, entry);
    source.addEventListener('abort', listener, {once: true});
  }
  const current = entry;
  current.callbacks.add(callback);
  return () => {
    current.callbacks.delete(callback);
    if (current.callbacks.size === 0) {
      source.removeEventListener('abort', current.listener);
      if (sources.get(source) === current) sources.delete(source);
    }
  };
}

/** Cancellation shared by browsers, Edge middleware and Node, without newer static signal APIs. */
export function composeSignals(signals: readonly AbortSignal[], timeoutMs?: number) {
  if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647)) {
    throw new RangeError('Cancellation timeout must be an integer between 0 and 2147483647 milliseconds');
  }
  const controller = new AbortController();
  const releases: Array<() => void> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (timer !== undefined) clearTimeout(timer);
    for (const release of releases) release();
    releases.length = 0;
  };
  const abort = (reason?: unknown) => { dispose(); controller.abort(reason); };
  const aborted = signals.find(signal => signal.aborted);
  if (aborted) abort(aborted.reason);
  else {
    for (const signal of new Set(signals)) {
      releases.push(subscribe(signal, abort));
    }
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), timeoutMs);
      // Node deadlines must not keep an otherwise finished worker alive.
      if (typeof timer === 'object') timer.unref?.();
    }
  }
  return {signal: controller.signal, dispose, abort};
}

/** Bare signals retain state until an input/deadline aborts; use scope for early disposal. */
export const abortSignals = {
  any: (signals: readonly AbortSignal[]) => composeSignals(signals).signal,
  timeout: (milliseconds: number) => composeSignals([], milliseconds).signal,
  scope: (signals: readonly AbortSignal[], milliseconds?: number) => composeSignals(signals, milliseconds),
};
