/** The page says whose photo or words it sends (`owner_id`). The sign-in cookie joins a request on its way out, so
 * someone who signs in at that instant could otherwise send them as their own. A page opened before this rule names
 * nobody and is served as before. */
export function belongsToAnother(claimed:unknown,userId:string):boolean{return claimed!==undefined&&claimed!==userId;}
export const OTHER_SIGN_IN={message_code:'route_0b8ac49fa994'} as const;
