/** Only for authorized profile/search identity projections; meal/share DTOs exclude display names. */
export default function PersonIdentity({handle,displayName,handlePrefix}:{handle:string;displayName:string|null;handlePrefix?:'@'}){
 return <>{displayName&&<span className="block break-words font-semibold" data-i18n-stored="display-name">{displayName}</span>}{displayName&&' '}<span className={displayName?'block break-words text-detail font-normal text-muted':'block break-words'} data-i18n-stored="handle">{handlePrefix}{handle}</span></>;
}
