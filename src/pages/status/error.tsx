import type {GetServerSidePropsContext} from 'next';
import AppError from '@/app/error';
import {statusDocument} from '@/lib/auth/status-document';
export default function PersonErrorStatus(){return <AppError error={null} retry={()=>window.location.reload()}/>;}
export function getServerSideProps(context:GetServerSidePropsContext){return statusDocument(context,503);}
