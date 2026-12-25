import type {AuthError} from './error-codes';

/** What the one sign-in page shows. The password is never part of it. */
export type EntryState={step:'email'|'password'|'create';next:'password'|'create';email:string;error:AuthError|null};
/** Moves that send nothing: change the email, start with another one, or swap between signing in and creating. */
export const ENTRY_MOVES=['change','other','to-create','to-password'] as const;
export type EntryMove=typeof ENTRY_MOVES[number];
export const entryMove=(value:unknown)=>ENTRY_MOVES.find(name=>name===value);
export function moveEntry(move:EntryMove,{next,email}:Pick<EntryState,'next'|'email'>):EntryState{
 if(move==='change')return {step:'email',next,email,error:null};
 if(move==='other')return {step:'email',next:'password',email:'',error:null};
 const to=move==='to-create'?'create':'password';
 return {step:email||to==='create'?to:'email',next:to,email,error:null};
}
