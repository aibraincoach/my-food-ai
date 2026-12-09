// Shared admission bounds for planning and executing one operator chunk.
export const BACKFILL_OBJECT_LIMIT=25;
export const BACKFILL_BYTE_LIMIT=64*1024*1024;
export const BACKFILL_MAX_OBJECT_BYTES=20*1024*1024;
export const BACKFILL_ADMISSION_MS=5*60*1000;
