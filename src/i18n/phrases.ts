/** Japanese texts mark with zero-width spaces where a line may end (see `phrases` in globals.css). Names read aloud go without them. */
export const spoken=(text:string)=>text.replaceAll('\u200b','');
