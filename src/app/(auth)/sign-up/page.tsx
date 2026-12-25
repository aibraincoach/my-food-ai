import {Suspense} from 'react';
import {EntryPage,type EntryPageProps} from '../_components/EntryPage';

export default function SignUpPage(props:EntryPageProps){return <Suspense fallback={null}><EntryPage {...props} next="create"/></Suspense>;}
