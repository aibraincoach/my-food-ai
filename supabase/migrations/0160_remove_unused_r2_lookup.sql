-- R2-only serving no longer selects a store per certificate.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
drop function public.read_media_r2_copies(text[]);
comment on table public.media_r2_copy is 'Verified R2 bytes for an immutable media path. Service-only backfill certificates; serving reads R2 directly in R2 mode.';
commit;
