/** Only for authorized profile/search identity projections; meal/share DTOs exclude display names. */
export default function PersonIdentity({handle,displayName}:{handle:string;displayName:string|null}){
 return <>{displayName&&<span className="block break-words font-semibold" data-i18n-stored="display-name">{displayName}</span>}{displayName&&' '}<span className={displayName?'block break-words text-detail font-normal text-muted':'block break-words'} data-i18n-stored="handle">@{handle}</span></>;
}
