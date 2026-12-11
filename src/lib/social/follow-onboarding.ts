import type {FollowSuggestion} from './public-feed';
export type OnboardingPerson={handle:string;avatar_url:string|null;shared_link:boolean;last_eaten_at:string|null};
/** The attributed descriptor is already current-privacy checked by its service.
 * No caller-provided account id, capability or hash enters the browser DTO. */
export function onboardingPeople(publicPeople:FollowSuggestion[],sharer:{handle:string;avatar_url:string|null;shared_link:true}|null):OnboardingPerson[]{
 const rows:OnboardingPerson[]=[];if(sharer)rows.push({handle:sharer.handle,avatar_url:sharer.avatar_url,shared_link:true,last_eaten_at:null});
 let recent=0;for(const person of publicPeople)if(recent<5&&!rows.some(row=>row.handle===person.handle)){rows.push({handle:person.handle,avatar_url:person.avatar_url,shared_link:false,last_eaten_at:person.last_eaten_at});recent++;}
 return rows;
}
export function followResult(value:unknown):'accepted'|'pending'{if(value!=='accepted'&&value!=='pending')throw Error('Invalid follow response');return value;}
export function followedCount(states:Record<string,'accepted'|'pending'|null>){return Object.values(states).filter(state=>state==='accepted').length;}
