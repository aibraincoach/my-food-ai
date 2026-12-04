import {getTranslations} from 'next-intl/server';
import {readAgentGuide} from '@/lib/agents/guide';
import GuideMarkdown from './GuideMarkdown';
export default async function AgentGuide(){
 const [source,t]=await Promise.all([readAgentGuide(),getTranslations('agents')]);
 return <main className="mx-auto flex w-full max-w-[800px] flex-col gap-4 px-screen-x py-8 text-[15px] leading-[1.6] text-text">
  <a href="/agents/guide.md" className="flex min-h-tap items-center underline underline-offset-2">{t('guideMarkdown')}</a>
  <article lang="en" className="flex min-w-0 flex-col gap-4"><GuideMarkdown source={source}/></article>
 </main>;
}
