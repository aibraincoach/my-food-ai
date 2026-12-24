import {agentReference,REFERENCE_INTRO,type ReferenceBlock} from '@/lib/agents/reference';
import {publicAppUrl} from '@/lib/brand';
import TryCall from './TryCall';
import './Reference.css';
import copy from '@/lib/agents/reference.en.json';
export const metadata={title:'API',description:REFERENCE_INTRO};
function Block({block}:{block:ReferenceBlock}){
 if(block.type==='text')return <p>{block.text}</p>;
 if(block.type==='code')return <pre className="agent-reference-code"><code>{block.text}</code></pre>;
 if(block.type==='steps')return <ol>{block.items.map(item=><li key={item}>{item}</li>)}</ol>;
 return <><table className="agent-reference-table"><thead><tr>{block.headers.map(header=><th scope="col" key={header}>{header}</th>)}</tr></thead><tbody>{block.rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody></table><div className="agent-reference-lines">{block.rows.map((row,i)=><dl key={i}>{row.map((cell,j)=><div key={j}><dt>{block.headers[j]}</dt><dd>{cell}</dd></div>)}</dl>)}</div></>;
}
export default function ApiReference(){const sections=agentReference(),howItWorks='How it works';return <main lang="en" className="agent-reference"><div className="agent-reference-inner"><header className="agent-reference-header"><h1>{copy.title}</h1><p>{REFERENCE_INTRO}</p><a href="/api.txt">{copy.curl} {publicAppUrl('/api.txt')}</a> <a href="/how-it-works">{howItWorks}</a></header><div className="agent-reference-layout"><nav aria-label={copy.index} className="agent-reference-index">{sections.map(section=><a href={'#'+section.id} key={section.id}>{section.title.toLowerCase()}</a>)}<a href="/api.txt">{copy.plainText}</a></nav><div>{sections.map(section=><section id={section.id} key={section.id} className="agent-reference-section"><h2><span aria-hidden="true">{copy.headingPrefix}</span>{section.title}</h2>{section.blocks.map((block,i)=><Block block={block} key={i}/>)}{section.id==='try'&&<TryCall/>}</section>)}</div></div></div></main>;}
