// Optional display metadata must never hide the meal when a read fails.
export async function optionalRead<T>(stage: string, read: () => PromiseLike<T>, fallback: T): Promise<T> {
  const started = Date.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([Promise.resolve().then(read), new Promise<T>((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Feed read timed out.')), 8000);
    })]);
  } catch { return fallback; }
  finally { if (timeout) clearTimeout(timeout); if (typeof window === 'undefined') console.info(`feed read ${stage} ${Date.now() - started}`); }
}

