-- RT 12-14: meal analysis can run on OpenAI (MODEL_PROVIDER=openai). A meal
-- identified there records its real model and host, so the provenance pair
-- accepts an OpenAI model name with host 'openai' beside the Meta and Baseten pairs.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
alter table public.posts drop constraint identify_identity_pair;
alter table public.posts add constraint identify_identity_pair check (
 (identify_model is null)=(identify_host is null) and (
 (identify_model is null and identify_host is null) or
 (identify_model='muse-spark-1.3' and identify_host='meta') or
 (identify_model ~ '^meta-models/muse-spark-open(-[[:alnum:]._-]+)?$' and length(identify_model)<=160 and identify_host='baseten') or
 (identify_model ~ '^gpt-[[:alnum:]._-]+$' and length(identify_model)<=80 and identify_host='openai')
));
commit;
