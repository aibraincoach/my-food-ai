/** Shared machine/API limits. String lengths retain the existing UTF-16 contract. */
export const AGENT_LIMITS = {
 caption:2000,correction:4000,listMinimum:1,listMaximum:50,listDefault:20,
 bodyBytes:65536,callsPerMinute:60,
} as const;
export const AGENT_SUCCESS = {list_meals:200,get_meal:200,log_meal:201,correct_meal:201} as const;
export const AGENT_ERROR_STATUS={invalid:400,unauthorized:401,forbidden:403,notFound:404,tooLarge:413,rateLimited:429,internal:500,unavailable:503} as const;
