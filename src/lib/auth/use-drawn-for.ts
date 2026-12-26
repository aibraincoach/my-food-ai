import {useEffect,useRef} from 'react';
import {storedSessionOwner} from './stored-session-owner';
/** Who this control was drawn for, for fetchAs. Reading it at the tap would name whoever has signed in from another tab since. */
export function useDrawnFor(){const person=useRef<string|null>(null);useEffect(()=>{person.current=storedSessionOwner();},[]);return person;}
