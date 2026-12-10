"use client";
import AppError from '@/app/error';

export default function PersonErrorStatus(){
  return <AppError error={null} retry={()=>window.location.reload()}/>;
}
