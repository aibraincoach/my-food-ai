import {createElement,Fragment,type ReactNode} from 'react';
// The trusted reference uses headings, paragraphs, lists and fenced code. React
// escapes every text node; documentation is never evaluated as HTML.
function inline(text:string):ReactNode[]{
 return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part,index)=>part.startsWith('`')?<code key={index} className="break-words rounded bg-field px-1 font-mono text-[13px]">{part.slice(1,-1)}</code>:part.startsWith('**')?<strong key={index}>{part.slice(2,-2)}</strong>:part);
}
export default function GuideMarkdown({source}:{source:string}){
 const lines=source.replaceAll('\r\n','\n').split('\n'),blocks:ReactNode[]=[];
 let fenced=false;
 for(const line of lines){
  if(line.startsWith('```')){fenced=!fenced;continue;}
  const prose=line.replace(/`[^`]+`/g,'');
  if(!fenced&&(/^(?:#{4,} |\s*\||\s*\d+[.)] )/.test(prose)||/\[[^\]]+\]\([^)]+\)/.test(prose)))throw Error('Unsupported guide markup');
 }
 for(let at=0;at<lines.length;){
  const line=lines[at];if(!line.trim()){at++;continue;}
  if(line.startsWith('```')){
   const language=line.slice(3).split(' ')[0],body:string[]=[];at++;
   while(at<lines.length&&lines[at]!=='```')body.push(lines[at++]);
   if(at===lines.length)throw Error('Unclosed guide code fence');at++;
   blocks.push(<pre key={blocks.length} data-language={language} className="overflow-x-auto rounded-[14px] bg-field p-4 text-[12px] leading-[1.6]"><code>{body.join('\n')}</code></pre>);continue;
  }
  const heading=/^(#{1,3}) (.+)$/.exec(line);
  if(heading){blocks.push(createElement('h'+heading[1].length,{key:blocks.length,className:'break-words pt-4 text-[20px] font-semibold'},inline(heading[2])));at++;continue;}
  if(line.startsWith('- ')){
   const items:string[]=[];while(at<lines.length&&lines[at].startsWith('- '))items.push(lines[at++].slice(2));
   blocks.push(<ul key={blocks.length} className="flex list-disc flex-col gap-2 pl-5">{items.map((item,index)=><li key={index}>{inline(item)}</li>)}</ul>);continue;
  }
  const paragraph:string[]=[];
  while(at<lines.length&&lines[at].trim()&&!/^(#{1,3} |```|- )/.test(lines[at]))paragraph.push(lines[at++]);
  if(!paragraph.length)throw Error('Unsupported guide block');
  blocks.push(<p key={blocks.length}>{inline(paragraph.join(' '))}</p>);
 }
 return <Fragment>{blocks}</Fragment>;
}
