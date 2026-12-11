import type {GetServerSidePropsContext} from 'next';
import NotFound from '@/app/not-found';
import {statusDocument} from '@/lib/auth/status-document';
export default NotFound;
export function getServerSideProps(context:GetServerSidePropsContext){return statusDocument(context,404);}
