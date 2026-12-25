'use client';
import {fetchAs} from '@/lib/auth/fetch-as';
import {storedSessionOwner} from '@/lib/auth/stored-session-owner';
import {DisplayError} from '@/i18n/display-error';
import {useFailureMessages} from '@/i18n/failure-messages';
import {CaptureFailureError,captureFailureText,failureFromResponse} from '@/lib/posts/capture-failure';
import {useTranslations} from 'next-intl';

import {useEffect,useRef,useState} from 'react';
import {Icon} from '@/components/ui/Icon';
import {encodeWav} from '@/lib/audio/wav-encoder';
import {audioRms,audioLevelBars,hasAudibleAudio} from '@/lib/audio/level';
import {MAX_RECORDING_SECONDS,STOP_CONFIRM_MS} from '@/lib/audio/limits';
type Capture={source:MediaStreamAudioSourceNode;analyser:AnalyserNode;frame:number|null;meterStopped:boolean;context:AudioContext;stream:MediaStream;node:AudioWorkletNode;chunks:Float32Array[];timer:ReturnType<typeof setTimeout>|null};
export default function VoiceRecorder({person:openedBy,postId,disabled,onTranscript,onActiveChange,onError,label}:{/** Who opened the sheet this sits in. Without it, whoever is signed in when recording starts. */person?:string|null;postId?:string;label?:string;disabled:boolean;onTranscript:(text:string)=>void;onActiveChange:(active:boolean)=>void;onError?:(message:string)=>void}){
 const tf=useFailureMessages();
 const t=useTranslations('capture');
 const [state,setState]=useState<'idle'|'starting'|'recording'|'sending'>('idle');const [error,setError]=useState('');const [level,setLevel]=useState(0);
 const capture=useRef<Capture|null>(null);const alive=useRef(true);const locked=useRef(false);const person=useRef<string|null>(null);const abort=useRef<AbortController|null>(null);
 const activeChange=useRef(onActiveChange);
 useEffect(()=>{activeChange.current=onActiveChange;},[onActiveChange]);
 const stopMeter=(record:Capture)=>{record.meterStopped=true;if(record.frame!==null)cancelAnimationFrame(record.frame);record.frame=null;};
 const cleanup=(record:Capture)=>{stopMeter(record);record.node.port.onmessage=null;record.analyser.disconnect();record.source.disconnect();if(record.timer)clearTimeout(record.timer);record.stream.getTracks().forEach(t=>t.stop());record.node.disconnect();void record.context.close();};
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;activeChange.current(false);abort.current?.abort();if(capture.current){cleanup(capture.current);capture.current=null;}};},[]);
 const stop=()=>{
  const record=capture.current;if(!record||locked.current)return;locked.current=true;stopMeter(record);setLevel(0);setState('sending');
  if(record.timer)clearTimeout(record.timer);record.stream.getTracks().forEach(t=>t.stop());
  // A recorder that never confirms must not hold the microphone or the box.
  const unconfirmed=setTimeout(()=>{
   capture.current=null;cleanup(record);locked.current=false;
   if(alive.current){const message=tf('transcriptionFailed');setError(message);onError?.(message);setState('idle');onActiveChange(false);}
  },STOP_CONFIRM_MS);
  record.timer=unconfirmed;
  record.node.port.onmessage=async({data})=>{
   if(data.samples)record.chunks.push(data.samples);if(!data.stopped)return;
   clearTimeout(unconfirmed);
   capture.current=null;cleanup(record);
   if(!alive.current){locked.current=false;return;}
   try{
    const wav=encodeWav(record.chunks,record.context.sampleRate);if(wav.byteLength<=44||!hasAudibleAudio(record.chunks))throw new DisplayError(t('noAudioRecorded'));
    const form=new FormData();form.append('audio',new Blob([wav],{type:'audio/wav'}),'correction.wav');form.append('draftId',crypto.randomUUID());if(postId)form.append('postId',postId);
    const controller=new AbortController();abort.current=controller;
    const response=await fetchAs(person.current,'/api/transcribe',{method:'POST',body:form,signal:controller.signal});const body=await response.json();
    if(!response.ok)throw new CaptureFailureError(failureFromResponse(body));
    if(alive.current)onTranscript(body.transcript);
   }catch(cause){if(alive.current){const message=cause instanceof CaptureFailureError ? captureFailureText(cause.failure,tf)! : cause instanceof DisplayError ? cause.message:tf('transcriptionFailed');setError(message);onError?.(message);}}
   finally{locked.current=false;if(alive.current){setState('idle');onActiveChange(false);}}
  };
  record.node.port.postMessage('stop');
 };
 const begin=async()=>{
  if(locked.current||disabled)return;locked.current=true;person.current=openedBy??storedSessionOwner();onActiveChange(true);setState('starting');setLevel(0);setError('');onError?.('');let stream:MediaStream|null=null;let context:AudioContext|null=null;
  try{
   if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext)throw new DisplayError(t('voiceUnavailable'));
   stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true}});
   if(!alive.current){stream.getTracks().forEach(t=>t.stop());return;}
   context=new AudioContext();await context.audioWorklet.addModule('/audio/recorder.js');await context.resume();
   if(!alive.current){stream.getTracks().forEach(t=>t.stop());await context.close();return;}
   const node=new AudioWorkletNode(context,'meal-recorder');const source=context.createMediaStreamSource(stream);const analyser=context.createAnalyser();analyser.fftSize=512;const samples=new Float32Array(analyser.fftSize);const record:Capture={context,stream,node,source,analyser,frame:null,meterStopped:false,chunks:[],timer:null};
   node.port.onmessage=({data})=>{if(data.samples)record.chunks.push(data.samples);};
   source.connect(node);source.connect(analyser);node.connect(context.destination);
   capture.current=record;const measure=()=>{if(record.meterStopped||!alive.current||capture.current!==record)return;analyser.getFloatTimeDomainData(samples);setLevel(audioLevelBars(audioRms(samples)));record.frame=requestAnimationFrame(measure);};record.frame=requestAnimationFrame(measure);record.timer=setTimeout(stop,MAX_RECORDING_SECONDS*1000);setState('recording');
  }catch(cause){stream?.getTracks().forEach(t=>t.stop());if(context)void context.close();if(alive.current){const message=cause instanceof CaptureFailureError ? captureFailureText(cause.failure,tf)! : cause instanceof DisplayError ? cause.message:t('microphoneFailed');setError(message);onError?.(message);setState('idle');onActiveChange(false);}}
  finally{locked.current=false;}
 };
 return <><button type="button" disabled={disabled||state==='starting'||state==='sending'} aria-label={state==='recording'?t('stopRecording'):(label??t('recordCorrection'))} aria-pressed={state==='recording'} onPointerDown={event=>event.preventDefault()} onClick={()=>{if(state==='recording')stop();else void begin();}} className={`flex min-h-tap min-w-tap items-center justify-center ${state==='recording'?'rounded-circle bg-text text-surface':'text-muted'}`}><Icon name="mic"/></button>{state!=='idle'?<span className="flex w-full items-center gap-2 text-meta text-muted">{state==='recording'?<span role="meter" aria-label={t('microphoneLevel')} aria-valuemin={0} aria-valuemax={5} aria-valuenow={level} className="flex h-4 items-end gap-0.5">{[0,1,2,3,4].map(bar=><span key={bar} aria-hidden="true" className={`w-1 transition-colors motion-reduce:transition-none ${level>bar?'bg-text':'bg-muted'}`} style={{height:4+bar*3}}/>)}</span>:null}<span role="status">{state==='starting'?t('startingMicrophone'):state==='recording'?t('recordingStatus'):t('transcribingStatus')}</span></span>:null}{error?<p role="alert" className="w-full text-meta text-muted">{error}</p>:null}</>;
}
