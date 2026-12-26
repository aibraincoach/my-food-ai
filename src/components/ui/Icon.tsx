import type { SVGProps } from 'react';
import { tokens } from '@/lib/theme/tokens';

export type IconName = 'link' | 'alert' | 'eye' | 'book' | 'waves' | 'pencil' | 'agent' | 'feed' | 'lock' | 'trash' | 'settings' | 'home' | 'search' | 'compass' | 'heart' | 'arrow-up' | 'plus' | 'days' | 'profile' | 'close' | 'back' | 'chevron-down' | 'camera' | 'thumb' | 'mic' | 'flip' | 'entry-camera' | 'entry-text' | 'entry-drink' | 'entry-coffee' | 'entry-meds' | 'thumb-up' | 'thumb-down' | 'comment' | 'log-again' | 'bookmark' | 'chevron-right' | 'clock' | 'photo-add' | 'pin' | 'person-plus' | 'check';
type Props = SVGProps<SVGSVGElement> & { name: IconName; active?: boolean; down?: boolean; size?: number; label?: string };

export function Icon({ name, active = false, down = false, size, label, style, ...props }: Props) {
  const strokeWidth = name === 'plus' || name === 'chevron-down' ? tokens.icon.strongStroke
    : name === 'back' || name === 'close' ? tokens.icon.navigationStroke
    : name === 'thumb' ? tokens.icon.thumbStroke : tokens.icon.stroke;
  const dimension = size ?? (name === 'chevron-down' ? tokens.spacing['icon-small'] : name === 'thumb' ? tokens.spacing['icon-thumb'] : tokens.spacing.icon);
  const shapes = {
    link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>,
    alert: <><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.2v.1"/></>,
    eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></>,
    book: <><path d="M5 5.5A2 2 0 0 1 7 4h12v14H7a2 2 0 0 0-2 2V5.5Z"/><path d="M5 20a2 2 0 0 1 2-2h12v2.5H7"/></>,
    waves: <path d="M4.5 9.5c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0M4.5 15.5c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0"/>,
    pencil: <path d="M15.5 5.5l3 3L9 18H6v-3l9.5-9.5Z"/>,
    agent: <path d="M9 3.5v4M15 3.5v4M6.5 7.5h11v3a5.5 5.5 0 0 1-11 0v-3ZM12 16v4.5"/>,
    feed: <><rect x="4.5" y="4.5" width="15" height="7" rx="2"/><rect x="4.5" y="14" width="15" height="5.5" rx="2"/></>,
    lock: <><rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></>,
    trash: <path d="M5 7h14M10 7V5h4v2M7 7l1 12.5h8L17 7"/>,
    settings: <><path d="m9.4 4.5.6-2.5h4l.6 2.5 1.8 1 2.5-.7 2 3.4-1.9 1.8v2l1.9 1.8-2 3.4-2.5-.7-1.8 1L14 22h-4l-.6-2.5-1.8-1-2.5.7-2-3.4L5 14v-2L3.1 10.2l2-3.4 2.5.7z"/><circle cx="12" cy="12" r="3.2"/></>,
    'person-plus': <><circle cx="10" cy="8" r="3.5"/><path d="M3 20c0-4 3-6 7-6s7 2 7 6M19 6v6M16 9h6"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    'thumb-up': <path d="M7 11v9H4v-9zM7 11l4-7c1.5 0 2.5 1 2.5 2.5V10h5c1 0 2 1 1.8 2l-1.2 6c-.2 1-1 2-2 2H7" />,
    'thumb-down': <path transform="rotate(180 12 12)" d="M7 11v9H4v-9zM7 11l4-7c1.5 0 2.5 1 2.5 2.5V10h5c1 0 2 1 1.8 2l-1.2 6c-.2 1-1 2-2 2H7" />,
    comment: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z" />,
    'log-again': <path d="M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" />,
    bookmark: <path d="M6 3h12v18l-6-4-6 4z" fill={active?'currentColor':'none'} />,
    'chevron-right': <path d="m9 5 7 7-7 7" />,
    clock: <path d="M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" />,
    'photo-add': <path d="M3 7h18v13H3zM7 7l2-3h6l2 3M3 13l5-4 5 4 4-3 4 3" />,
    pin: <path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />,
    'entry-camera': <path d="M3 7h3l2-3h8l2 3h3v13H3z M12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7" />,
    'entry-text': <path d="M4 6h16M4 12h10M4 18h7" />,
    'entry-drink': <path d="M6 3h12l-1.5 17h-9z M7 9h10" />,
    'entry-coffee': <path d="M4 8h12v7a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z M16 10h2a2 2 0 0 1 0 4h-2 M7 4v2M10 3v3" />,
    'entry-meds': <><rect x="3.5" y="8.5" width="17" height="7" rx="3.5" transform="rotate(-45 12 12)" /><path d="m8.8 8.8 6.4 6.4" /></>,
    home: <path d="M3 11 12 3l9 8v10h-6v-6H9v6H3z" fill={active ? 'currentColor' : 'none'} />,
    compass: <><circle cx="12" cy="12" r="9"/><path d="m16 8-2 6-6 2 2-6z" fill={active ? 'currentColor' : 'none'}/></>,
    'arrow-up': <path d="M12 20V4m-6 6 6-6 6 6"/>,
    heart: <path d="M12 20 4.5 12.8a4.5 4.5 0 0 1 6.4-6.4L12 7.5l1.1-1.1a4.5 4.5 0 0 1 6.4 6.4z" fill={active ? 'currentColor' : 'none'}/>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    days: <><rect x="3" y="5" width="18" height="16" rx="2" fill={active ? 'currentColor' : 'none'} /><path d="M3 10h18M8 3v4M16 3v4" stroke={active ? tokens.colors.surface : 'currentColor'} /></>,
    profile: <><circle cx="12" cy="8" r="4" fill={active ? 'currentColor' : 'none'} /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" fill={active ? 'currentColor' : 'none'} /></>,
    close: <path d="M6 6l12 12M18 6 6 18" />,
    back: <path d="M15 5l-7 7 7 7" />,
    'chevron-down': <path d="m6 9 6 6 6-6" />,
    camera: <><rect x="3" y="7" width="18" height="13" rx="2" /><circle cx="12" cy="13.5" r="3.5" /><path d="M9 7l1.5-3h3L15 7" /></>,
    flip: <path d="M4 12a8 8 0 0 1 14-5l2 2M20 12a8 8 0 0 1-14 5l-2-2M20 4v5h-5M4 20v-5h5" />,
    thumb: <path d="M7 11v9H4v-9zM7 11l4-7c1.5 0 2.5 1 2.5 2.5V10h5c1 0 2 1 1.8 2l-1.2 6c-.2 1-1 2-2 2H7" />,
    mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  };
  return <svg viewBox="0 0 24 24" width={dimension} height={dimension} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} style={{ ...style, ...(down ? { transform: 'rotate(180deg)' } : {}) }} {...props}>{shapes[name]}</svg>;
}
