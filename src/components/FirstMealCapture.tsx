'use client';
import {useRouter} from 'next/navigation';
import CaptureSheet from '@/components/CaptureSheet';

export default function FirstMealCapture(){
 const router=useRouter();
 return <CaptureSheet initialMode="photo" onClose={()=>router.replace('/?view=mine')}/>;
}
