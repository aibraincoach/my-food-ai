/** Keep a destructive request undoable until the timer expires. A page closing
 * flushes it with keepalive; either path may commit the operation only once. */
export function delayAction(ms: number, run: (keepalive?: boolean) => void | Promise<void>, options: {flushOnHidden?: boolean} = {}): {undo(): void; flush(): void} {
  let pending=true;
  const finish=(keepalive=false)=>{
    if (!pending) return;
    pending=false;
    clearTimeout(timer);
    window.removeEventListener('pagehide',flush);
    if(typeof document!=='undefined')document.removeEventListener('visibilitychange',visibility);
    void run(keepalive);
  };
  const flush=()=>finish(true);
  const visibility=()=>{if(document.visibilityState==='hidden')flush();};
  const timer=setTimeout(()=>finish(),ms);
  window.addEventListener('pagehide',flush);
  if(options.flushOnHidden&&typeof document!=='undefined')document.addEventListener('visibilitychange',visibility);
  return {flush,undo(){if(!pending)return;pending=false;clearTimeout(timer);window.removeEventListener('pagehide',flush);
    if(typeof document!=='undefined')document.removeEventListener('visibilitychange',visibility);}};
}
