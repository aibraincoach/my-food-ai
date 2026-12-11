// The outer middleware response owns404. Render the existing screen directly:
// throwing notFound() here can produce a streamed fragment without a document.
export {default} from '@/app/not-found';
