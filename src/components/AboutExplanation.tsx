import {getTranslations} from 'next-intl/server';

export default async function AboutExplanation() {
 const t=await getTranslations('about');
 const MODELS=[
 {name:'SAM 3.1',id:'sam-3.1',job:t('samJob')},
 {name:'Muse Spark 1.3',id:'muse-spark-1.3',job:t('sparkJob')},
 {name:'Muse Voice Transcribe 1.0',id:'muse-voice-transcribe-1.0',job:t('voiceJob')},
 {name:'Muse Spark Open (Meta open weights on Baseten)',id:'meta-models/muse-spark-open-1026',job:t('openJob')},
];
 return <>
  <h1 className="text-title">{t('title')}</h1>
  <p className="mt-3 text-detail text-muted">{t('description')}</p>
  <h2 className="mt-6 text-sheet-title">{t('photoTitle')}</h2>
  <ol className="mt-2 list-decimal space-y-2 pl-5 text-detail">
   <li>{t('upload')}</li>
   <li>{t('outline')}</li>
   <li>{t('name')}</li>
   <li>{t('source')}</li>
   <li>{t('correction')}</li>
   <li>{t('leftovers')}</li>
  </ol>
  <h2 className="mt-6 text-sheet-title">{t('modelsTitle')}</h2>
  <ul className="mt-2 space-y-3 text-detail">{MODELS.map(model=><li key={model.id}><span className="font-semibold">{model.name}</span> <span className="text-muted">({model.id})</span><br/>{model.job}</li>)}</ul>
  <p className="mt-3 text-detail text-muted">{t('modelNote')}</p>
  <h2 className="mt-6 text-sheet-title">{t('dataTitle')}</h2>
  <p className="mt-2 text-detail">{t('dataDescription')}</p>
 </>;
}
