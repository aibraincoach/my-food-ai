// -50 dBFS RMS: shared by the live meter and captured-PCM silence check.
export const SILENCE_RMS = 10 ** (-50 / 20);
export function audioRms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (const sample of samples) sum += Number.isFinite(sample) ? sample * sample : 0;
  return Math.sqrt(sum / samples.length);
}
export function audioLevelBars(rms: number): number {
  if (!Number.isFinite(rms) || rms <= SILENCE_RMS) return 0;
  return Math.min(5, Math.max(1, Math.floor((20 * Math.log10(rms) + 50) / 10) + 1));
}
// Use captured audio, not animation observations: background/throttled frames
// must not reject a valid recording. Short windows preserve a brief utterance.
export function hasAudibleAudio(chunks: Float32Array[]): boolean {
  for (const chunk of chunks) {
    for (let start = 0; start < chunk.length; start += 128) {
      if (audioRms(chunk.subarray(start, start + 128)) > SILENCE_RMS) return true;
    }
  }
  return false;
}
