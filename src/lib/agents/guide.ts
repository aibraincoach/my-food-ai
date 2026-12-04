import 'server-only';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
export type GuidePart={language:'en'|'ja';source:string};
/** The Markdown endpoint defaults to the canonical English reference. */
export function readAgentGuide(language:'en'|'ja'='en'){
 return readFile(path.join(process.cwd(),language==='ja'?'docs/agents.ja.md':'docs/agents.md'),'utf8');
}
/** Replace just the translated section; missing or duplicate source anchors fail visibly. */
export async function agentGuideParts(language:'en'|'ja'):Promise<GuidePart[]>{
 const source=await readAgentGuide();if(language==='en')return[{language:'en',source}];
 const marker='## Use with ChatGPT\n',at=source.indexOf(marker);
 if(at<0||source.indexOf(marker,at+marker.length)>=0)throw new Error('The canonical ChatGPT section must appear once.');
 const end=source.indexOf('\n## ',at+marker.length),translated=await readAgentGuide('ja');
 if(!translated.startsWith('## ChatGPT で使う\n')||[...translated.matchAll(/^## /gm)].length!==1)throw new Error('The Japanese ChatGPT section is invalid.');
 return[{language:'en',source:source.slice(0,at)},{language:'ja',source:translated},...(end>=0?[{language:'en' as const,source:source.slice(end+1)}]:[])];
}
