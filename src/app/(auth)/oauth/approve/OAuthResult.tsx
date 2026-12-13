/** A drawn result: mark, one line, one muted line, one link back to the client. */
export function OAuthResult({mark,title,body,href,link}:{mark:string;title:string;body:string;href:string;link:string}){
  return <section className="flex flex-col items-center gap-[14px] text-center" aria-live="polite">
    <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-field text-[22px] font-semibold">{mark}</span>
    <h1 className="text-[22px] font-semibold">{title}</h1>
    <p className="text-comment text-muted">{body}</p>
    <a href={href} className="flex h-field-h w-full items-center justify-center rounded-field bg-text text-body font-semibold text-surface">{link}</a>
  </section>;
}
