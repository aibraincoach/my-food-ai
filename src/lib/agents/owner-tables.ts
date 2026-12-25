import {AgentError} from './tokens';
/** #1807 read_table allowlist: every public table is either listed here with
 * explicit non-secret columns and an indexed order key, or named in
 * REFUSED_TABLES. Secret-named columns never appear in any allowed list. */
export type OwnerTable={table:string;columns:readonly string[];orderBy:readonly string[]};
export const SECRET_COLUMN=/secret|password|passwd|token_hash|(?:^|_)hash(?:$|_)|sha256|api_key|private_key|encrypted|credential|request_key|cipher_key/i;
export const isSecretColumn=(name:string):boolean=>SECRET_COLUMN.test(name);
export const OWNER_TABLES:readonly OwnerTable[]=[
 {table:'profiles',columns:['id','handle','role','created_at','hints_seen','identify_provider','avatar_media_id','default_visibility','display_name','avatar_large_px','avatar_size_media_id','group_suggestions_enabled','group_notify'],orderBy:['id']},
 {table:'posts',columns:['id','user_id','caption','eaten_at','visibility','status','created_at','fail_reason','analysis_initialized_at','active_job_id','search_tsv','needs_input','servings','render_time_zone','agent_token_id','identify_model','identify_host','pending_items','deleted_at','summary_comment_id','open_identify_failed','removal_analysis_base','share_code','author_locale','source_post_id','save_as_meal','question','show_on_map'],orderBy:['id']},
 {table:'post_media',columns:['id','post_id','storage_path','position','width','height','kind','phash','not_eaten','mirror_revision'],orderBy:['id']},
 {table:'post_items',columns:['id','post_id','name','portion_text','portion_grams','confidence','source','created_at','superseded_at','supersedes','not_eaten_grams','count_text','not_eaten_count_text','gtin','not_eaten_calories'],orderBy:['id']},
 {table:'item_nutrition',columns:['post_item_id','calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg','micronutrients','source_ref','food_category','record_description','record_data_type','resolution','name_ja'],orderBy:['post_item_id']},
 {table:'post_comments',columns:['id','post_id','author','body','created_at','reverted_at','message','media_id'],orderBy:['id']},
 {table:'post_feedback',columns:['post_id','user_id','verdict','created_at','model_comment_id','item_fingerprint'],orderBy:['post_id','user_id']},
 {table:'jobs',columns:['id','post_id','kind','priority','status','attempts','created_at','started_at','finished_at','error','run_after','payload'],orderBy:['id']},
 {table:'fdc_cache',columns:['query','response','fetched_at'],orderBy:['query']},
 {table:'post_locations',columns:['post_id','lat','lng','accuracy_m','captured_at'],orderBy:['post_id']},
 {table:'model_calls',columns:['id','post_id','kind','started_at','duration_ms','input_tokens','output_tokens','request_text','response_text','fdc_id','error','model','host','reference_ref'],orderBy:['id']},
 {table:'intake_logs',columns:['id','user_id','kind','amount','logged_at','created_at','ml','label','post_id','source','post_item_id'],orderBy:['id']},
 {table:'post_upload_drafts',columns:['id','user_id','caption','eaten_at','shots','location','cleanup_job_id','published','created_at','save_as_meal','render_time_zone','not_eaten_position','not_eaten_positions','audience','author_locale','upload_generation','show_on_map'],orderBy:['id']},
 {table:'barcode_corrections',columns:['id','gtin','user_id','name','pack_amount','pack_unit','serving_amount','serving_unit','per_100','source','created_at','updated_at'],orderBy:['id']},
 {table:'label_readings',columns:['id','user_id','photo_path','reading','created_at'],orderBy:['id']},
 {table:'saved_meals',columns:['id','user_id','name','source_post_id','items','created_at','last_logged_at','drinks'],orderBy:['id']},
 {table:'post_photo_attachments',columns:['id','post_id','user_id','stage_path','target_path','position','not_eaten','cleanup_job_id','media_id','created_at'],orderBy:['id']},
 {table:'agent_tokens',columns:['id','user_id','name','token_last4','created_at','last_used_at','revoked_at','mode','access_kind','expires_at'],orderBy:['id']},
 {table:'agent_activity',columns:['id','token_id','user_id','action','post_id','meal_count','created_at'],orderBy:['id']},
 {table:'food_post_operations',columns:['operation_id','user_id','cancelled','post_id','created_at'],orderBy:['operation_id']},
 {table:'copy_post_operations',columns:['operation_id','user_id','source_id','saved','eaten_at','cancelled','post_id','last_logged','created_at'],orderBy:['operation_id']},
 {table:'drink_post_operations',columns:['operation_id','user_id','kind','upload_id','post_id','cancelled','created_at'],orderBy:['operation_id']},
 {table:'sugar_total_backfill_0050',columns:['post_item_id','previous_sugar_g','applied_sugar_g'],orderBy:['post_item_id']},
 {table:'upload_failures',columns:['id','user_id','created_at','post_id','kind','stage','status','detail','bytes','mime','user_agent'],orderBy:['id']},
 {table:'retention_summary',columns:['id','ran_at','table_name','rule','day','kind','deleted'],orderBy:['id']},
 {table:'freeze_reports',columns:['id','user_id','created_at','events','user_agent','build','camera_permission'],orderBy:['id']},
 {table:'jp_foods',columns:['food_number','name_ja','food_group','name_ja_2015','name_en','name_en_source','identity_status','refuse_percent','nutrients','raw_values','source_manifest','imported_at'],orderBy:['food_number']},
 {table:'follows',columns:['follower_id','followee_id','status','created_at','accepted_at'],orderBy:['follower_id','followee_id']},
 {table:'meal_share_links',columns:['post_id','enabled','show_name','created_at','replaced_at'],orderBy:['post_id']},
 {table:'saved_copy_repair_receipts',columns:['post_id','intent','repaired_state'],orderBy:['post_id']},
 {table:'media_r2_copy',columns:['path','bytes','verified_at'],orderBy:['path']},
 {table:'public_audience_notices',columns:['user_id','shown_at'],orderBy:['user_id']},
 {table:'anonymous_meal_reservations',columns:['user_id','post_id','created_at'],orderBy:['user_id']},
 {table:'meal_reports',columns:['id','request_id','post_id','user_id','outbox_id','kind','target_item_id','reason','note','model_comment_id','fingerprint','snapshot','created_at'],orderBy:['id']},
 {table:'meal_groups',columns:['id','user_id','caption_override','dismissed_at','created_at','updated_at'],orderBy:['id']},
 {table:'meal_group_posts',columns:['group_id','post_id','user_id','position','added_at'],orderBy:['group_id','post_id']},
 {table:'meal_group_questions',columns:['id','user_id','anchor_post_id','post_ids','last_photo_at','due_at','sent_at','answered_at','created_at','updated_at'],orderBy:['id']},
 {table:'meal_group_dismissals',columns:['user_id','anchor_post_id','dismissed_at'],orderBy:['user_id','anchor_post_id']},
 {table:'share_tokens',columns:['sharer_id','target_kind','target_id','target_private','created_at'],orderBy:['created_at','hash']},
 {table:'share_attributions',columns:['new_user_id','sharer_id','target_kind','target_id','target_private','created_at'],orderBy:['new_user_id']},
 {table:'official_example_accounts',columns:['user_id','enabled'],orderBy:['user_id']},
 {table:'official_example_meals',columns:['post_id','user_id'],orderBy:['post_id']},
 {table:'official_example_photo_credits',columns:['media_id','author','source_url','licence','licence_url'],orderBy:['media_id']},
 {table:'admin_content_audit',columns:['id','actor_id','actor_kind','target_id','surface','action','object_id','request_nonce','role_before','role_after','viewed_at','agent_token_id','tool'],orderBy:['id']},
 {table:'post_photo_screens',columns:['media_id','post_id','generation','verdict','released','decided_at'],orderBy:['media_id']},
 {table:'photo_screen_inspections',columns:['id','actor_id','post_id','media_id','generation','created_at','expires_at','used_action','used_at'],orderBy:['id']},
 {table:'photo_screen_decisions',columns:['id','actor_id','post_id','media_id','generation','action','verdict','inspection_id','created_at'],orderBy:['id']},
 {table:'share_follow_opt_outs',columns:['follower_id','followee_id'],orderBy:['follower_id','followee_id']},
 {table:'r2_primary_staging_retry',columns:['path','created_at','attempts','last_error','last_attempt_at'],orderBy:['path']},
 {table:'post_likes',columns:['post_id','user_id','created_at'],orderBy:['post_id','user_id']},
 {table:'post_replies',columns:['id','post_id','user_id','body','media_id','created_at'],orderBy:['id']},
 {table:'meal_daily_statistics',columns:['post_id','day','views','link_opens'],orderBy:['post_id','day']},
 {table:'handle_history',columns:['old_handle','user_id','changed_at'],orderBy:['old_handle']},
];
export const REFUSED_TABLES:readonly string[]=[
 'worker_lease','push_subscriptions','worker_wake_config','label_read_limits','agent_token_hits','user_call_hits',
 'nutrition_provenance_format','social_search_hits','meal_link_failures','meal_report_outbox','meal_report_mail_gate',
 'anonymous_expiry_scan','share_token_issuance','meds_vitamins','fdc_outage_state','meal_group_share_links','venues','follow_request_notices','reference_foods',
];
// Visible-but-denied columns: real columns no agent tool may return. Kept out
// of OWNER_TABLES (never selectable) and out of secret handling (not secrets).
// meal_reports.opened_* — PLAN-1468 admin-console opened tracking (#0194); not
// exposed on owner MCP readers (owners use admin RPCs / UI, not raw SQL tools).
export const REFUSED_COLUMNS:readonly string[]=['post_items.box','post_items.mask_path','meal_group_posts.auto_join_pending','meal_group_questions.send_claimed_at','meal_group_questions.push_attempts','meal_group_questions.push_outcome','meal_reports.opened_at','meal_reports.opened_by','meal_reports.reasons','profiles.app_open_at','post_locations.place_id','post_locations.place_distance_m','post_locations.owner_lat','post_locations.owner_lng','post_locations.owner_accuracy_m','post_upload_drafts.venue','share_follow_opt_outs.written_by'];
const byTable=new Map(OWNER_TABLES.map(entry=>[entry.table,entry]));
export function resolveReadTable(table:unknown,columns:unknown,filters:unknown):{table:string;columns:string[];filters:Record<string,string|number|boolean|null>}{
 if(typeof table!=='string')throw new AgentError('ownerMcpTableRefused',403);
 const spec=byTable.get(table);
 if(!spec||REFUSED_TABLES.includes(table))throw new AgentError('ownerMcpTableRefused',403);
 let selected:string[];
 if(columns===undefined||columns===null)selected=[...spec.columns];
 else{
  if(!Array.isArray(columns)||columns.length<1||columns.length>100)throw new AgentError('ownerMcpInvalidArgs',400);
  selected=[];
  for(const column of columns){
   if(typeof column!=='string'||!spec.columns.includes(column)||isSecretColumn(column))throw new AgentError('ownerMcpTableRefused',403);
   if(!selected.includes(column))selected.push(column);
  }
 }
 const safeFilters:Record<string,string|number|boolean|null>={};
 if(filters!==undefined&&filters!==null){
  if(typeof filters!=='object'||Array.isArray(filters))throw new AgentError('ownerMcpInvalidArgs',400);
  for(const [key,value] of Object.entries(filters as Record<string,unknown>)){
   if(!spec.columns.includes(key)||isSecretColumn(key))throw new AgentError('ownerMcpTableRefused',403);
   if(value!==null&&typeof value!=='string'&&typeof value!=='number'&&typeof value!=='boolean')throw new AgentError('ownerMcpInvalidArgs',400);
   safeFilters[key]=value as string|number|boolean|null;
  }
 }
 return {table:spec.table,columns:selected,filters:safeFilters};
}
export function tableListing(){return {tables:OWNER_TABLES.map(entry=>({table:entry.table,columns:[...entry.columns],order_by:[...entry.orderBy]}))};}
