import {normalizeHandle} from './handle';
// Metadata is an untrusted suggestion, never permission to assign a profile.
export function pendingHandle(value: unknown): string {
  return normalizeHandle(value)??'';
}
