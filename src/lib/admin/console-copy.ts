// Round27 header explicitly specifies English only, including for JA viewers.
// Keep the drawing's English copy in both dictionaries; this is not a translation.
import messages from '../../../messages/en.json';
import jaMessages from '../../../messages/ja.json';
export const consoleCopy=messages.adminConsole;
// Follow-up #1807: the Agent connections section speaks the viewer's language.
export const sectionCopyForLocale=(locale:string)=>(locale.startsWith('ja')?jaMessages:messages).adminConsole;
