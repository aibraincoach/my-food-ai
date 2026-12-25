import {Suspense} from 'react';
import {EntryPage,type EntryPageProps} from '../_components/EntryPage';

export default function SignInPage(props:EntryPageProps){return <Suspense fallback={null}><EntryPage {...props} next="password"/></Suspense>;}
