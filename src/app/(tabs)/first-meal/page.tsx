import {Suspense} from 'react';
import {redirect} from 'next/navigation';
import {createClient} from '@/lib/supabase/server';
import FirstMealCapture from '@/components/FirstMealCapture';

export default function FirstMealPage(){
 return <Suspense fallback={null}><FirstMeal/></Suspense>;
}
async function FirstMeal(){
 const db=await createClient();
 const {data:{user},error}=await db.auth.getUser();
 if(error||!user)redirect('/sign-up');
 return <FirstMealCapture/>;
}
