import type {GuidePart} from '@/lib/agents/guide';
import GuideMarkdown from './GuideMarkdown';
export default function GuideContent({parts}:{parts:GuidePart[]}){
 return <>{parts.map((part,index)=><article key={index} lang={part.language} className="flex min-w-0 flex-col gap-4"><GuideMarkdown source={part.source}/></article>)}</>;
}
